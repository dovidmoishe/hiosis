use fixture_market::model::{quote, Side};

#[test]
fn quotes_preserve_backing_and_round_in_favor_of_the_pool() {
    for seed in [2, 17, 1_000_000_000] {
        for gross in [1, 10, 100_000_000] {
            for side in [Side::Yes, Side::No] {
                let (next, received) = quote([seed; 2], side, gross, true).unwrap();
                let i = side as usize;
                assert_eq!(next[i] + received, seed + gross);
                assert_eq!(next[1 - i], seed + gross);
                assert!(u128::from(next[0]) * u128::from(next[1]) >= u128::from(seed).pow(2));
                let (after_sale, required) = quote(next, side, gross, false).unwrap();
                assert!(required >= received);
                assert_eq!(after_sale[1 - i], seed);
            }
        }
    }
}

#[test]
fn invalid_quotes_fail_without_wrapping() {
    assert!(quote([1; 2], Side::Yes, 1, false).is_err());
    assert!(quote([1; 2], Side::Yes, 0, true).is_err());
    assert!(quote([u64::MAX; 2], Side::No, 1, true).is_err());
}

#[test]
fn mixed_trades_keep_each_possible_winner_fully_collateralized() {
    let mut collateral = 1_000_000_000;
    let mut reserves = [collateral; 2];
    let mut issued = [0u64; 2];
    for step in 0..200 {
        let side = if step % 3 == 0 { Side::No } else { Side::Yes };
        let i = side as usize;
        let buy = step % 5 != 4;
        let gross = if buy { 5_000_000 + step } else { 2_000_000 };
        let (next, tokens) = quote(reserves, side, gross, buy).unwrap();
        if buy {
            issued[i] += tokens;
            collateral += gross;
        } else {
            issued[i] -= tokens;
            collateral -= gross;
        }
        reserves = next;
        for outcome in 0..2 {
            assert_eq!(issued[outcome] + reserves[outcome], collateral);
        }
    }
}
