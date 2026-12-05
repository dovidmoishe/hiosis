use crate::accounts::{send, signer, token};
use crate::model::{add, portion, require, Market, Outcome, Phase, Side};
use pinocchio::{
    account_info::AccountInfo as Account, instruction::Signer, program_error::ProgramError,
    ProgramResult,
};
use pinocchio_token::instructions::Burn;

pub fn redeem(
    state: &Market,
    market: &Account,
    actor: &Account,
    remaining: &[Account],
    side: Side,
    tokens: u64,
    market_signer: Signer,
) -> ProgramResult {
    require(state.phase == Phase::Settled && tokens > 0)?;
    signer(actor)?;
    let [vault, cash, mint, position, token_program] = remaining else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    require(
        vault.key() == &state.vault
            && mint.key() == &state.mints[side as usize]
            && token_program.key() == &pinocchio_token::ID,
    )?;
    token(cash, &state.collateral, actor.key())?;
    token(position, mint.key(), actor.key())?;
    Burn {
        account: position,
        mint,
        authority: actor,
        amount: tokens,
    }
    .invoke()?;
    send(
        vault,
        cash,
        market,
        state.outcome.payout(side, tokens),
        &[market_signer],
    )?;
    Ok(())
}

pub fn distribute(
    program: &pinocchio::pubkey::Pubkey,
    state: &mut Market,
    market: &Account,
    remaining: &[Account],
    market_signer: Signer,
    pool: Option<pinocchio::pubkey::Pubkey>,
) -> ProgramResult {
    require(state.phase == Phase::Settled && !state.distributed)?;
    let (remaining, prize) = match pool {
        Some(key) => {
            let [_, _, _, _, pool_account, prize_vault] = remaining else {
                return Err(ProgramError::NotEnoughAccountKeys);
            };
            require(pool_account.key() == &key)?;
            (&remaining[..4], Some((pool_account, prize_vault)))
        }
        None => (remaining, None),
    };
    let [vault, platform, team, token_program] = remaining else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    require(vault.key() == &state.vault && token_program.key() == &pinocchio_token::ID)?;
    token(platform, &state.collateral, &state.creator)?;
    let pool_payout = add(
        state.outcome.payout(Side::Yes, state.reserves[0]),
        state.outcome.payout(Side::No, state.reserves[1]),
    )?;
    let signers = [market_signer];
    let team_allocation = if state.outcome == Outcome::Void {
        0
    } else {
        portion(state.fees, state.terms.team_share_bps)
    };
    let contribution = if let Some((pool, prize_vault)) = prize {
        crate::prizes::collect(
            program,
            pool,
            prize_vault,
            market,
            vault,
            team_allocation,
            &signers,
        )?
    } else {
        0
    };
    let platform_fees = if state.outcome == Outcome::Void {
        0
    } else {
        let team_fees = team_allocation - contribution;
        token(
            team,
            &state.collateral,
            &state.terms.wallets[state.outcome as usize],
        )?;
        send(vault, team, market, team_fees, &signers)?;
        state.fees - team_allocation
    };
    send(
        vault,
        platform,
        market,
        add(pool_payout, platform_fees)?,
        &signers,
    )?;
    state.distributed = true;
    Ok(())
}
