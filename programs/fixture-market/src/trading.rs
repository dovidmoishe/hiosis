use crate::{
    accounts::{allocate, send, signer, token},
    model::{
        add, portion, quote, require, Instruction, Market, MarketError, Outcome, Phase, Result,
    },
};
use pinocchio::{
    account_info::AccountInfo as Account,
    instruction::{Seed, Signer},
    program_error::ProgramError,
    pubkey::{find_program_address, Pubkey},
    ProgramResult,
};
use pinocchio_token::instructions::{Burn, MintTo};

fn paid(program: &Pubkey, receipt: &Account) -> Result<u64> {
    require(receipt.is_owned_by(program))?;
    let data = receipt.try_borrow_data()?;
    Ok(u64::from_le_bytes(
        data[..]
            .try_into()
            .map_err(|_| ProgramError::InvalidAccountData)?,
    ))
}

pub fn trade(
    program: &Pubkey,
    state: &mut Market,
    accounts: &[Account],
    order: Instruction,
    now: i64,
    market_signer: Signer,
) -> ProgramResult {
    let (side, gross, limit, expiry, buy) = match order {
        Instruction::Buy {
            side,
            gross,
            min_tokens,
            expiry,
        } => (side, gross, min_tokens, expiry, true),
        Instruction::Sell {
            side,
            gross,
            max_tokens,
            expiry,
        } => (side, gross, max_tokens, expiry, false),
        _ => return Err(ProgramError::InvalidInstructionData),
    };
    let [market, actor, vault, cash, mint, position, receipt, system, token_program] = accounts
    else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    signer(actor)?;
    if state.phase != Phase::Open || now >= state.terms.cutoff {
        return Err(MarketError::TradingClosed.into());
    }
    if now > expiry {
        return Err(MarketError::QuoteExpired.into());
    }
    require(
        vault.key() == &state.vault
            && mint.key() == &state.mints[side as usize]
            && system.key() == &pinocchio_system::ID
            && token_program.key() == &pinocchio_token::ID,
    )?;
    token(cash, &state.collateral, actor.key())?;
    token(position, mint.key(), actor.key())?;
    let (next, tokens) = quote(state.reserves, side, gross, buy)?;
    if (buy && tokens < limit) || (!buy && tokens > limit) {
        return Err(MarketError::SlippageExceeded.into());
    }
    let fee = portion(gross, state.terms.fee_bps);
    let (address, bump) = find_program_address(&[b"fees", market.key(), actor.key()], program);
    require(receipt.key() == &address)?;
    if fee > 0 {
        if !receipt.is_owned_by(program) {
            let bump_bytes = [bump];
            let seeds = [
                Seed::from(b"fees".as_slice()),
                Seed::from(market.key()),
                Seed::from(actor.key()),
                Seed::from(&bump_bytes),
            ];
            allocate(program, actor, receipt, 8, Signer::from(&seeds))?;
        }
        let total = add(paid(program, receipt)?, fee)?;
        receipt
            .try_borrow_mut_data()?
            .copy_from_slice(&total.to_le_bytes());
    }
    if buy {
        send(cash, vault, actor, add(gross, fee)?, &[])?;
        MintTo {
            mint,
            account: position,
            mint_authority: market,
            amount: tokens,
        }
        .invoke_signed(&[market_signer])?;
    } else {
        Burn {
            account: position,
            mint,
            authority: actor,
            amount: tokens,
        }
        .invoke()?;
        send(vault, cash, market, gross - fee, &[market_signer])?;
    }
    state.volume = state
        .volume
        .checked_add(gross.into())
        .ok_or(ProgramError::ArithmeticOverflow)?;
    state.fees = add(state.fees, fee)?;
    state.reserves = next;
    Ok(())
}

pub fn refund(
    program: &Pubkey,
    state: &Market,
    market: &Account,
    actor: &Account,
    remaining: &[Account],
    market_signer: Signer,
) -> ProgramResult {
    let [vault, cash, receipt, token_program] = remaining else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    require(
        state.phase == Phase::Settled
            && state.outcome == Outcome::Void
            && vault.key() == &state.vault
            && token_program.key() == &pinocchio_token::ID,
    )?;
    let (address, _) = find_program_address(&[b"fees", market.key(), actor.key()], program);
    require(receipt.key() == &address)?;
    token(cash, &state.collateral, actor.key())?;
    let amount = paid(program, receipt)?;
    require(amount > 0)?;
    send(vault, cash, market, amount, &[market_signer])?;
    receipt.try_borrow_mut_data()?.fill(0);
    Ok(())
}

/// Release receipt rent to its original payer once every refund entitlement is settled.
pub fn close_receipt(
    program: &Pubkey,
    state: &Market,
    market: &Account,
    payer: &Account,
    remaining: &[Account],
) -> ProgramResult {
    let [receipt] = remaining else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    let (address, _) = find_program_address(&[b"fees", market.key(), payer.key()], program);
    require(receipt.key() == &address && state.phase == Phase::Settled)?;
    let balance = paid(program, receipt)?;
    require(state.outcome != Outcome::Void || balance == 0)?;
    let lamports = add(payer.lamports(), receipt.lamports())?;
    *payer.try_borrow_mut_lamports()? = lamports;
    receipt.close()
}
