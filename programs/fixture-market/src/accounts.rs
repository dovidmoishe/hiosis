use crate::model::require;
use pinocchio::{
    account_info::AccountInfo as Account,
    instruction::Signer,
    program_error::ProgramError,
    pubkey::Pubkey,
    sysvars::{rent::Rent, Sysvar},
    ProgramResult,
};
use pinocchio_system::instructions::{Allocate, Assign, Transfer as PayRent};
use pinocchio_token::{
    instructions::Transfer,
    state::{AccountState, TokenAccount},
};

pub fn signer(account: &Account) -> ProgramResult {
    if account.is_signer() {
        Ok(())
    } else {
        Err(ProgramError::MissingRequiredSignature)
    }
}
pub fn token(account: &Account, mint: &Pubkey, owner: &Pubkey) -> ProgramResult {
    let data = TokenAccount::from_account_info(account)?;
    require(
        data.owner() == owner && data.mint() == mint && data.state() == AccountState::Initialized,
    )
}
pub fn send(
    from: &Account,
    to: &Account,
    authority: &Account,
    amount: u64,
    signers: &[Signer],
) -> ProgramResult {
    require(from.key() != to.key())?;
    Transfer {
        from,
        to,
        authority,
        amount,
    }
    .invoke_signed(signers)
}
/// Allocate even if someone previously sent lamports to this PDA.
pub fn allocate(
    program: &Pubkey,
    payer: &Account,
    account: &Account,
    space: usize,
    authority: Signer,
) -> ProgramResult {
    require(account.is_owned_by(&pinocchio_system::ID) && account.data_len() == 0)?;
    let needed = Rent::get()?
        .minimum_balance(space)
        .saturating_sub(account.lamports());
    if needed > 0 {
        PayRent {
            from: payer,
            to: account,
            lamports: needed,
        }
        .invoke()?;
    }
    let signers = [authority];
    Allocate {
        account,
        space: space as u64,
    }
    .invoke_signed(&signers)?;
    Assign {
        account,
        owner: program,
    }
    .invoke_signed(&signers)
}
