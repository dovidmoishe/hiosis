use borsh::{BorshDeserialize, BorshSerialize};
use pinocchio::{program_error::ProgramError, pubkey::Pubkey, ProgramResult};

/// Stable errors a wallet can distinguish when preparing or retrying a trade.
#[repr(u32)]
pub enum MarketError {
    TradingClosed = 1,
    QuoteExpired = 2,
    SlippageExceeded = 3,
    ChallengeWindowOpen = 4,
}
impl From<MarketError> for ProgramError {
    fn from(error: MarketError) -> Self {
        ProgramError::Custom(error as u32)
    }
}

pub type Result<T> = core::result::Result<T, ProgramError>;
pub fn require(condition: bool) -> ProgramResult {
    if condition {
        Ok(())
    } else {
        Err(ProgramError::InvalidArgument)
    }
}
pub fn add(a: u64, b: u64) -> Result<u64> {
    a.checked_add(b).ok_or(ProgramError::ArithmeticOverflow)
}

#[derive(BorshSerialize, BorshDeserialize, Clone, Copy, PartialEq, Eq, Debug)]
pub enum Side {
    Yes,
    No,
}
#[derive(BorshSerialize, BorshDeserialize, Clone, Copy, PartialEq, Eq, Debug)]
pub enum Outcome {
    Yes,
    No,
    Void,
}
#[derive(BorshSerialize, BorshDeserialize, Clone, Copy, PartialEq, Eq, Debug)]
pub enum Phase {
    Funded,
    Open,
    Paused,
    Closed,
    Proposed,
    UnderReview,
    Settled,
}
#[derive(BorshSerialize, BorshDeserialize)]
pub struct Terms {
    pub fixture: [u8; 16],
    pub teams: [[u8; 16]; 2],
    pub wallets: [Pubkey; 2],
    pub reviewer: Pubkey,
    pub cutoff: i64,
    pub review_seconds: u32,
    pub fee_bps: u16,
    pub team_share_bps: u16,
}
#[derive(BorshSerialize, BorshDeserialize)]
pub enum Instruction {
    Fund {
        terms: Terms,
        seed: u64,
    },
    Open,
    Pause,
    Close,
    Buy {
        side: Side,
        gross: u64,
        min_tokens: u64,
        expiry: i64,
    },
    Sell {
        side: Side,
        gross: u64,
        max_tokens: u64,
        expiry: i64,
    },
    Propose {
        outcome: Outcome,
        revision: u64,
    },
    Hold,
    Finalize {
        outcome: Outcome,
        revision: u64,
    },
    Redeem {
        side: Side,
        tokens: u64,
    },
    Distribute,
    Refund,
    CloseReceipt,
    CreatePrizePool {
        tournament: [u8; 16],
        shares: [u16; 5],
        reviewer: Pubkey,
    },
    FundTournament {
        terms: Terms,
        seed: u64,
    },
    PayStandings {
        snapshot: [u8; 16],
        teams: [[u8; 16]; 5],
        wallets: [Pubkey; 5],
    },
    ClaimTeamShare {
        count: u8,
        index: u8,
        proof: Vec<Pubkey>,
    },
}

#[derive(BorshSerialize, BorshDeserialize)]
pub struct Market {
    pub version: u8,
    pub terms: Terms,
    pub creator: Pubkey,
    pub vault: Pubkey,
    pub collateral: Pubkey,
    pub mints: [Pubkey; 2],
    pub bump: u8,
    pub phase: Phase,
    pub reserves: [u64; 2],
    pub volume: u128,
    pub fees: u64,
    pub revision: u64,
    pub outcome: Outcome,
    pub review_until: i64,
    pub distributed: bool,
}

pub fn portion(amount: u64, bps: u16) -> u64 {
    (u128::from(amount) * u128::from(bps) / 10_000) as u64
}

/// Exact collateral traded before fees. Round the remaining inventory up on both paths.
pub fn quote(reserves: [u64; 2], side: Side, gross: u64, buy: bool) -> Result<([u64; 2], u64)> {
    require(gross > 0 && reserves[0] > 0 && reserves[1] > 0)?;
    let i = side as usize;
    let [chosen, other] = [reserves[i], reserves[1 - i]];
    let other_after = if buy {
        add(other, gross)?
    } else {
        other
            .checked_sub(gross)
            .filter(|v| *v > 0)
            .ok_or(ProgramError::InsufficientFunds)?
    };
    let product = u128::from(chosen) * u128::from(other);
    let chosen_after = u64::try_from(product.div_ceil(other_after.into()))
        .map_err(|_| ProgramError::ArithmeticOverflow)?;
    let tokens = if buy {
        add(chosen - chosen_after, gross)?
    } else {
        add(chosen_after - chosen, gross)?
    };
    let mut next = reserves;
    next[i] = chosen_after;
    next[1 - i] = other_after;
    Ok((next, tokens))
}

impl Outcome {
    pub fn payout(self, side: Side, amount: u64) -> u64 {
        match (self, side) {
            (Self::Void, _) => amount / 2,
            (Self::Yes, Side::Yes) | (Self::No, Side::No) => amount,
            _ => 0,
        }
    }
}
