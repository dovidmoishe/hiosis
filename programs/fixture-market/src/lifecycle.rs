use crate::{
    accounts::signer,
    model::{require, Instruction, Market, MarketError, Phase},
};
use pinocchio::{account_info::AccountInfo as Account, program_error::ProgramError, ProgramResult};

pub fn transition(
    state: &mut Market,
    actor: &Account,
    instruction: Instruction,
    now: i64,
) -> ProgramResult {
    signer(actor)?;
    let admin = actor.key() == &state.creator;
    let reviewer = actor.key() == &state.terms.reviewer;
    match instruction {
        Instruction::Open => {
            require(
                admin
                    && matches!(state.phase, Phase::Funded | Phase::Paused)
                    && now < state.terms.cutoff,
            )?;
            state.phase = Phase::Open;
        }
        Instruction::Pause => {
            require(admin && state.phase == Phase::Open)?;
            state.phase = Phase::Paused;
        }
        Instruction::Close => {
            require(
                (admin || now >= state.terms.cutoff)
                    && matches!(state.phase, Phase::Funded | Phase::Open | Phase::Paused),
            )?;
            state.phase = Phase::Closed;
        }
        Instruction::Propose { outcome, revision } => {
            require(
                admin
                    && matches!(state.phase, Phase::Closed | Phase::UnderReview)
                    && revision > state.revision,
            )?;
            state.revision = revision;
            state.outcome = outcome;
            state.review_until = now
                .checked_add(state.terms.review_seconds.into())
                .ok_or(ProgramError::ArithmeticOverflow)?;
            state.phase = Phase::Proposed;
        }
        Instruction::Hold => {
            require((admin || reviewer) && state.phase == Phase::Proposed)?;
            state.phase = Phase::UnderReview;
        }
        Instruction::Finalize { outcome, revision } => {
            require(
                reviewer
                    && outcome == state.outcome
                    && revision == state.revision
                    && state.phase == Phase::Proposed,
            )?;
            if now < state.review_until {
                return Err(MarketError::ChallengeWindowOpen.into());
            }
            state.phase = Phase::Settled;
        }
        _ => return Err(ProgramError::InvalidInstructionData),
    }
    Ok(())
}
