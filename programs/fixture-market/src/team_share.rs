use crate::{
    accounts::{allocate, send, signer, token},
    model::{portion, require, Market, Outcome, Phase},
};
use pinocchio::{
    account_info::AccountInfo as Account,
    instruction::{Seed, Signer},
    program_error::ProgramError,
    pubkey::{find_program_address, Pubkey},
    ProgramResult,
};
#[cfg(not(target_os = "solana"))]
fn digest(parts: &[&[u8]]) -> Pubkey {
    use sha2::{Digest, Sha256};
    let mut hash = Sha256::new();
    for part in parts {
        hash.update(part);
    }
    hash.finalize().into()
}

#[cfg(target_os = "solana")]
fn digest(parts: &[&[u8]]) -> Pubkey {
    let mut hash = [0u8; 32];
    // SAFETY: the syscall reads the live slices and writes exactly 32 output bytes.
    unsafe {
        pinocchio::syscalls::sol_sha256(
            parts.as_ptr().cast(),
            parts.len() as u64,
            hash.as_mut_ptr(),
        );
    }
    hash
}

// A new market commits the lineup root and count in its immutable team payout address.
// The bitmap is created by the first claimant and never reset or closed.
#[allow(clippy::too_many_arguments)]
pub fn claim(
    program: &Pubkey,
    state: &Market,
    market: &Account,
    member: &Account,
    accounts: &[Account],
    count: u8,
    index: u8,
    proof: &[Pubkey],
) -> ProgramResult {
    let [authority, vault, cash, system, token_program] = accounts else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    signer(member)?;
    require(
        state.phase == Phase::Settled
            && state.distributed
            && count > 0
            && count <= 100
            && index < count,
    )?;
    require(system.key() == &pinocchio_system::ID && token_program.key() == &pinocchio_token::ID)?;
    let side = match state.outcome {
        Outcome::Yes => 0,
        Outcome::No => 1,
        Outcome::Void => return Err(ProgramError::InvalidArgument),
    };
    require(proof.len() == usize::from(count).next_power_of_two().ilog2() as usize)?;
    let mut node = digest(&[&[0, index], member.key()]);
    for (depth, sibling) in proof.iter().enumerate() {
        let (left, right) = if (index >> depth) & 1 == 0 {
            (&node, sibling)
        } else {
            (sibling, &node)
        };
        node = digest(&[&[1], left, right]);
    }
    let n = [count];
    let seeds = &[
        b"lineup".as_slice(),
        market.key(),
        &state.terms.teams[side],
        &n,
        &node,
    ];
    let (address, bump) = find_program_address(seeds, program);
    require(authority.key() == &address && address == state.terms.wallets[side])?;
    token(vault, &state.collateral, &address)?;
    token(cash, &state.collateral, member.key())?;
    let bump = [bump];
    let sign_seeds = [
        Seed::from(seeds[0]),
        Seed::from(market.key()),
        Seed::from(&state.terms.teams[side]),
        Seed::from(&n),
        Seed::from(&node),
        Seed::from(&bump),
    ];
    if authority.is_owned_by(&pinocchio_system::ID) {
        allocate(program, member, authority, 13, Signer::from(&sign_seeds))?;
    }
    require(authority.is_owned_by(program) && authority.data_len() == 13)?;
    {
        let mut bitmap = authority.try_borrow_mut_data()?;
        let cell = &mut bitmap[usize::from(index / 8)];
        let bit = 1u8 << (index % 8);
        require(*cell & bit == 0)?;
        *cell |= bit;
    }
    let allocation = portion(state.fees, state.terms.team_share_bps);
    let net = if state.version == 2 {
        allocation - allocation / 10
    } else {
        allocation
    };
    let amount = net / u64::from(count) + u64::from(u64::from(index) < net % u64::from(count));
    require(amount > 0)?;
    send(vault, cash, authority, amount, &[Signer::from(&sign_seeds)])
}
