mod accounts;
mod lifecycle;
pub mod model;
mod prizes;
mod settlement;
mod team_share;
mod trading;

use accounts::{allocate, send, signer, token};
use borsh::{BorshDeserialize, BorshSerialize};
use model::{require, Instruction, Market, Outcome, Phase, Terms};
use pinocchio::{
    account_info::AccountInfo as Account,
    instruction::{Seed, Signer},
    program_error::ProgramError,
    pubkey::{find_program_address, Pubkey},
    sysvars::{clock::Clock, Sysvar},
    ProgramResult,
};
use pinocchio_token::state::{Mint, TokenAccount};

pinocchio::entrypoint!(process_instruction);

pub fn process_instruction(program: &Pubkey, accounts: &[Account], bytes: &[u8]) -> ProgramResult {
    let instruction =
        Instruction::try_from_slice(bytes).map_err(|_| ProgramError::InvalidInstructionData)?;
    let [market, actor, remaining @ ..] = accounts else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    let now = Clock::get()?.unix_timestamp;
    match instruction {
        Instruction::CreatePrizePool {
            tournament,
            shares,
            reviewer,
        } => {
            return prizes::create(
                program, market, actor, remaining, tournament, shares, reviewer,
            )
        }
        Instruction::PayStandings {
            snapshot,
            teams,
            wallets,
        } => return prizes::pay(program, market, actor, remaining, snapshot, teams, wallets),
        Instruction::Fund { terms, seed } => {
            return fund(program, market, actor, remaining, terms, seed, now, None)
        }
        Instruction::FundTournament { terms, seed } => {
            let (pool, accounts) = remaining
                .split_last()
                .ok_or(ProgramError::NotEnoughAccountKeys)?;
            return fund(
                program,
                market,
                actor,
                accounts,
                terms,
                seed,
                now,
                Some(pool),
            );
        }
        _ => {}
    }
    require(market.is_owned_by(program) && market.is_writable())?;
    let (mut state, pool) = {
        let data = market.try_borrow_data()?;
        let mut reader = &data[..];
        let state =
            Market::deserialize(&mut reader).map_err(|_| ProgramError::InvalidAccountData)?;
        let pool = match state.version {
            1 if reader.is_empty() => None,
            2 => Some(Pubkey::try_from(reader).map_err(|_| ProgramError::InvalidAccountData)?),
            _ => return Err(ProgramError::InvalidAccountData),
        };
        (state, pool)
    };
    let creator = state.creator;
    let fixture = state.terms.fixture;
    let bump = [state.bump];
    let seeds = [
        Seed::from(b"market".as_slice()),
        Seed::from(&creator),
        Seed::from(&fixture),
        Seed::from(&bump),
    ];
    let market_signer = Signer::from(&seeds);
    match instruction {
        order @ (Instruction::Buy { .. } | Instruction::Sell { .. }) => {
            trading::trade(program, &mut state, accounts, order, now, market_signer)?
        }
        Instruction::Redeem { side, tokens } => settlement::redeem(
            &state,
            market,
            actor,
            remaining,
            side,
            tokens,
            market_signer,
        )?,
        Instruction::Distribute => {
            settlement::distribute(program, &mut state, market, remaining, market_signer, pool)?
        }
        Instruction::ClaimTeamShare {
            count,
            index,
            proof,
        } => {
            return team_share::claim(
                program, &state, market, actor, remaining, count, index, &proof,
            )
        }
        Instruction::Refund => {
            trading::refund(program, &state, market, actor, remaining, market_signer)?
        }
        Instruction::CloseReceipt => {
            trading::close_receipt(program, &state, market, actor, remaining)?
        }
        other => lifecycle::transition(&mut state, actor, other, now)?,
    }
    state
        .serialize(&mut &mut market.try_borrow_mut_data()?[..])
        .map_err(|_| ProgramError::InvalidAccountData)
}

#[allow(clippy::too_many_arguments)]
fn fund(
    program: &Pubkey,
    market: &Account,
    owner: &Account,
    remaining: &[Account],
    terms: Terms,
    seed: u64,
    now: i64,
    pool: Option<&Account>,
) -> ProgramResult {
    let [collateral, source, vault, yes, no, system, token_program] = remaining else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    signer(owner)?;
    require(system.key() == &pinocchio_system::ID && token_program.key() == &pinocchio_token::ID)?;
    require(
        seed > 0
            && terms.cutoff > now
            && terms.review_seconds > 0
            && terms.fee_bps < 10_000
            && terms.team_share_bps <= 10_000,
    )?;
    require(
        terms.reviewer != *owner.key()
            && terms.teams[0] != terms.teams[1]
            && terms.wallets[0] != terms.wallets[1],
    )?;
    let (key, bump) = find_program_address(&[b"market", owner.key(), &terms.fixture], program);
    require(
        market.key() == &key
            && yes.key() != no.key()
            && yes.key() != collateral.key()
            && no.key() != collateral.key(),
    )?;
    let currency = Mint::from_account_info(collateral)?;
    require(currency.is_initialized() && currency.decimals() == 6)?;
    drop(currency);
    for a in [yes, no] {
        let mint = Mint::from_account_info(a)?;
        require(
            mint.is_initialized()
                && mint.mint_authority() == Some(&key)
                && !mint.has_freeze_authority()
                && mint.decimals() == 6
                && mint.supply() == 0,
        )?;
    }
    token(source, collateral.key(), owner.key())?;
    token(vault, collateral.key(), &key)?;
    {
        let custody = TokenAccount::from_account_info(vault)?;
        require(!custody.has_delegate() && !custody.has_close_authority() && !custody.is_native())?;
    }
    let fixture = terms.fixture;
    let state = Market {
        version: if pool.is_some() { 2 } else { 1 },
        terms,
        creator: *owner.key(),
        vault: *vault.key(),
        collateral: *collateral.key(),
        mints: [*yes.key(), *no.key()],
        bump,
        phase: Phase::Funded,
        reserves: [seed; 2],
        volume: 0,
        fees: 0,
        revision: 0,
        outcome: Outcome::Void,
        review_until: 0,
        distributed: false,
    };
    let mut data = borsh::to_vec(&state).map_err(|_| ProgramError::InvalidAccountData)?;
    if let Some(pool) = pool {
        prizes::register(program, pool, owner.key(), collateral.key())?;
        data.extend_from_slice(pool.key());
    }
    let bump_seed = [bump];
    let seeds = [
        Seed::from(b"market".as_slice()),
        Seed::from(owner.key()),
        Seed::from(&fixture),
        Seed::from(&bump_seed),
    ];
    allocate(program, owner, market, data.len(), Signer::from(&seeds))?;
    send(source, vault, owner, seed, &[])?;
    market.try_borrow_mut_data()?.copy_from_slice(&data);
    Ok(())
}
