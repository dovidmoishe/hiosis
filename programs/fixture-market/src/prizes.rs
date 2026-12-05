use crate::{
    accounts::{allocate, send, signer, token},
    model::{add, require, Result},
};
use borsh::{BorshDeserialize, BorshSerialize};
use pinocchio::{
    account_info::AccountInfo as Account,
    instruction::{Seed, Signer},
    program_error::ProgramError,
    pubkey::{find_program_address, Pubkey},
    ProgramResult,
};
use pinocchio_token::state::{Mint, TokenAccount};

const POOL_TAG: u8 = 80;
#[derive(BorshSerialize, BorshDeserialize)]
struct Pool {
    tag: u8,
    tournament: [u8; 16],
    creator: Pubkey,
    reviewer: Pubkey,
    collateral: Pubkey,
    vault: Pubkey,
    shares: [u16; 5],
    bump: u8,
    pending: u64,
    contributions: u64,
    paid: bool,
    snapshot: [u8; 16],
}
impl Pool {
    fn load(program: &Pubkey, account: &Account) -> Result<Self> {
        require(account.is_owned_by(program) && account.is_writable())?;
        let pool = Self::try_from_slice(&account.try_borrow_data()?)
            .map_err(|_| ProgramError::InvalidAccountData)?;
        require(pool.tag == POOL_TAG && !pool.paid)?;
        Ok(pool)
    }
    fn save(&self, account: &Account) -> ProgramResult {
        self.serialize(&mut &mut account.try_borrow_mut_data()?[..])
            .map_err(|_| ProgramError::InvalidAccountData)
    }
}
pub fn create(
    program: &Pubkey,
    account: &Account,
    creator: &Account,
    remaining: &[Account],
    tournament: [u8; 16],
    shares: [u16; 5],
    reviewer: Pubkey,
) -> ProgramResult {
    let [mint, vault, system] = remaining else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    signer(creator)?;
    require(
        system.key() == &pinocchio_system::ID && reviewer != *creator.key() && reviewer != [0; 32],
    )?;
    require(
        shares.iter().all(|s| *s > 0)
            && shares.iter().map(|&s| u32::from(s)).sum::<u32>() == 10_000,
    )?;
    let (key, bump) = find_program_address(&[b"prizes", creator.key(), &tournament], program);
    require(account.key() == &key)?;
    let currency = Mint::from_account_info(mint)?;
    require(currency.is_initialized() && currency.decimals() == 6)?;
    token(vault, mint.key(), &key)?;
    let custody = TokenAccount::from_account_info(vault)?;
    require(!custody.has_delegate() && !custody.has_close_authority() && !custody.is_native())?;
    let pool = Pool {
        tag: POOL_TAG,
        tournament,
        creator: *creator.key(),
        reviewer,
        collateral: *mint.key(),
        vault: *vault.key(),
        shares,
        bump,
        pending: 0,
        contributions: 0,
        paid: false,
        snapshot: [0; 16],
    };
    let bump_bytes = [bump];
    let seeds = [
        Seed::from(b"prizes".as_slice()),
        Seed::from(creator.key()),
        Seed::from(&tournament),
        Seed::from(&bump_bytes),
    ];
    let data = borsh::to_vec(&pool).map_err(|_| ProgramError::InvalidAccountData)?;
    allocate(program, creator, account, data.len(), Signer::from(&seeds))?;
    account.try_borrow_mut_data()?.copy_from_slice(&data);
    Ok(())
}

pub fn register(
    program: &Pubkey,
    account: &Account,
    creator: &Pubkey,
    mint: &Pubkey,
) -> ProgramResult {
    let mut pool = Pool::load(program, account)?;
    require(&pool.creator == creator && &pool.collateral == mint)?;
    pool.pending = add(pool.pending, 1)?;
    pool.save(account)
}

pub fn collect(
    program: &Pubkey,
    account: &Account,
    destination: &Account,
    market: &Account,
    source: &Account,
    team_allocation: u64,
    signers: &[Signer],
) -> Result<u64> {
    let mut pool = Pool::load(program, account)?;
    require(destination.key() == &pool.vault && pool.pending > 0)?;
    let contribution = team_allocation / 10;
    if contribution > 0 {
        send(source, destination, market, contribution, signers)?;
    }
    pool.pending -= 1;
    pool.contributions = add(pool.contributions, contribution)?;
    pool.save(account)?;
    Ok(contribution)
}

/// Both officials sign the snapshot, ordered team IDs and wallet owners in one transaction.
pub fn pay(
    program: &Pubkey,
    account: &Account,
    creator: &Account,
    remaining: &[Account],
    snapshot: [u8; 16],
    teams: [[u8; 16]; 5],
    wallets: [Pubkey; 5],
) -> ProgramResult {
    let [reviewer, vault, recipients @ .., token_program] = remaining else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    let mut pool = Pool::load(program, account)?;
    signer(creator)?;
    signer(reviewer)?;
    require(
        creator.key() == &pool.creator
            && reviewer.key() == &pool.reviewer
            && vault.key() == &pool.vault
            && token_program.key() == &pinocchio_token::ID,
    )?;
    require(pool.pending == 0 && snapshot != [0; 16])?;
    let count = recipients.len();
    require((1..=5).contains(&count))?;
    // The unchanged five-slot wire format commits to exactly these recipients.
    require(
        teams[count..].iter().all(|id| *id == [0; 16])
            && wallets[count..].iter().all(|id| *id == [0; 32]),
    )?;
    let total = TokenAccount::from_account_info(vault)?.amount();
    let weights = &pool.shares[..count];
    let sum: u128 = weights.iter().map(|&weight| u128::from(weight)).sum();
    let mut payouts = [0u64; 5];
    for (rank, &weight) in weights.iter().enumerate().skip(1) {
        payouts[rank] = (u128::from(total) * u128::from(weight) / sum) as u64;
    }
    // Every base unit is paid. First place receives rounding dust.
    payouts[0] = total - payouts[1..].iter().sum::<u64>();
    let bump_bytes = [pool.bump];
    let seeds = [
        Seed::from(b"prizes".as_slice()),
        Seed::from(&pool.creator),
        Seed::from(&pool.tournament),
        Seed::from(&bump_bytes),
    ];
    let signers = [Signer::from(&seeds)];
    for (rank, destination) in recipients.iter().enumerate() {
        require(
            teams[rank] != [0; 16]
                && !teams[..rank].contains(&teams[rank])
                && wallets[rank] != [0; 32]
                && !wallets[..rank].contains(&wallets[rank]),
        )?;
        token(destination, &pool.collateral, &wallets[rank])?;
        send(vault, destination, account, payouts[rank], &signers)?;
    }
    pool.snapshot = snapshot;
    pool.paid = true;
    pool.save(account)
}
