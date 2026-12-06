"""Exercise the compiled SBF and classic SPL Token programs in LiteSVM."""
from pathlib import Path
from struct import pack, unpack_from
import unittest
from hashlib import sha256

from solders.instruction import AccountMeta, Instruction
from solders.keypair import Keypair
from solders.litesvm import LiteSVM
from solders.pubkey import Pubkey
from solders.system_program import CreateAccountParams, create_account
from solders.transaction import Transaction
from solders.transaction_metadata import FailedTransactionMetadata

TOKEN = Pubkey.from_string("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA")
SYSTEM = Pubkey.default()
PROGRAM = Pubkey.new_unique()
SO = Path(__file__).resolve().parents[1] / "target/deploy/fixture_market.so"
UNIT = 10**6


class Fixture(unittest.TestCase):
    def setUp(self):
        self.vm = LiteSVM().with_default_programs()
        self.vm.add_program_from_file(PROGRAM, SO)
        self.creator, self.trader, self.reviewer = (Keypair() for _ in range(3))
        for wallet in (self.creator, self.trader, self.reviewer):
            self.vm.airdrop(wallet.pubkey(), 10**9)
        fixture = bytes(range(16))
        self.market = self.pda(b"market", bytes(self.creator.pubkey()), fixture)
        self.receipt = self.pda(b"fees", bytes(self.market), bytes(self.trader.pubkey()))
        self.currency = self.mint(self.creator.pubkey())
        self.mints = [self.mint(self.market) for _ in range(2)]
        self.platform = self.account(self.currency, self.creator.pubkey(), 2000 * UNIT)
        self.vault = self.account(self.currency, self.market, 0)
        self.cash = self.account(self.currency, self.trader.pubkey(), 1000 * UNIT)
        self.positions = [self.account(m, self.trader.pubkey(), 0) for m in self.mints]
        teams = [Pubkey.new_unique() for _ in range(2)]
        self.team_cash = [self.account(self.currency, team, 0) for team in teams]
        self.cutoff = self.vm.get_clock().unix_timestamp + 300
        terms = (fixture + bytes([1])*16 + bytes([2])*16 + b"".join(map(bytes, teams))
                 + bytes(self.reviewer.pubkey()) + pack("<qIHH", self.cutoff, 30, 100, 5000))
        self.call(self.creator, bytes([0]) + terms + pack("<Q", 1000*UNIT),
                  [self.currency, self.platform, self.vault, *self.mints, SYSTEM, TOKEN])
        self.call(self.creator, bytes([1]))

    @staticmethod
    def pda(*seeds):
        return Pubkey.find_program_address(seeds, PROGRAM)[0]

    def create_token_account(self, space, initialize):
        key = Keypair()
        addr = key.pubkey()
        allocate = create_account(CreateAccountParams(
            from_pubkey=self.creator.pubkey(), to_pubkey=addr,
            lamports=self.vm.minimum_balance_for_rent_exemption(space), space=space, owner=TOKEN))
        tx = Transaction.new_signed_with_payer(
            [allocate, initialize(addr)], self.creator.pubkey(),
            [self.creator, key], self.vm.latest_blockhash())
        result = self.vm.send_transaction(tx)
        self.assertNotIsInstance(result, FailedTransactionMetadata, str(result))
        return addr

    def mint(self, authority):
        # SPL InitializeMint2 with six decimals and no freeze authority.
        return self.create_token_account(82, lambda addr: Instruction(
            TOKEN, bytes([20, 6]) + bytes(authority) + bytes([0]),
            [AccountMeta(addr, False, True)]))

    def account(self, mint, owner, amount):
        # SPL InitializeAccount3; a nonzero amount is test collateral from the faucet.
        addr = self.create_token_account(165, lambda addr: Instruction(
            TOKEN, bytes([18]) + bytes(owner),
            [AccountMeta(addr, False, True), AccountMeta(mint, False, False)]))
        if amount:
            mint_to = Instruction(TOKEN, pack("<BQ", 7, amount), [
                AccountMeta(mint, False, True), AccountMeta(addr, False, True),
                AccountMeta(self.creator.pubkey(), True, False)])
            tx = Transaction.new_signed_with_payer(
                [mint_to], self.creator.pubkey(), [self.creator], self.vm.latest_blockhash())
            result = self.vm.send_transaction(tx)
            self.assertNotIsInstance(result, FailedTransactionMetadata, str(result))
        return addr

    def balance(self, account):
        return unpack_from("<Q", self.vm.get_account(account).data, 64)[0]

    def call(self, actor, data, rest=(), success=True, target=None, cosigner=None):
        # Unique blockhash allows intentional resubmission of the same instruction.
        self.vm.expire_blockhash()
        keys = [AccountMeta(target or self.market, False, True), AccountMeta(actor.pubkey(), True, True)]
        keys.extend(AccountMeta(k, cosigner is not None and k == cosigner.pubkey(), k not in (TOKEN, SYSTEM)) for k in rest)
        ix = Instruction(PROGRAM, data, keys)
        signers = [actor, cosigner] if cosigner else [actor]
        tx = Transaction.new_signed_with_payer([ix], actor.pubkey(), signers, self.vm.latest_blockhash())
        result = self.vm.send_transaction(tx)
        failed = isinstance(result, FailedTransactionMetadata)
        self.assertEqual(failed, not success, str(result))

    def trade(self, side, buy, gross, limit, success=True):
        data = pack("<BBQQq", 4 if buy else 5, side, gross, limit, self.cutoff)
        self.call(self.trader, data, [self.vault, self.cash, self.mints[side], self.positions[side],
                                     self.receipt, SYSTEM, TOKEN], success)

    def advance(self, timestamp):
        clock = self.vm.get_clock()
        clock.unix_timestamp = timestamp
        self.vm.set_clock(clock)

    def settle(self, outcome):
        self.advance(self.cutoff)
        self.trade(0, True, UNIT, 0, False)
        self.call(self.trader, bytes([3]))
        self.call(self.creator, pack("<BBQ", 6, 1, 1))
        self.call(self.reviewer, bytes([7]))
        self.call(self.creator, pack("<BBQ", 6, outcome, 2))
        final = pack("<BBQ", 8, outcome, 2)
        self.call(self.reviewer, final, success=False)
        self.advance(self.cutoff + 30)
        self.call(self.creator, final, success=False)
        self.call(self.reviewer, pack("<BBQ", 8, 1, 1), success=False)
        self.call(self.reviewer, final)

    def scenario(self, outcome):
        self.trade(0, True, 100*UNIT, 300*UNIT, False)
        self.trade(0, True, 100*UNIT, 190*UNIT)
        self.assertEqual(self.balance(self.positions[0]), 190_909_090)
        # A late SPL burn failure must roll back the tentative fee receipt update.
        receipt_before = self.vm.get_account(self.receipt).data
        self.trade(1, False, UNIT, 10*UNIT, False)
        self.assertEqual(self.vm.get_account(self.receipt).data, receipt_before)
        self.call(self.creator, bytes([2]))
        self.trade(1, True, UNIT, 1, False)
        self.call(self.creator, bytes([1]))
        self.trade(1, True, 40*UNIT, 1)
        self.trade(1, False, 10*UNIT, 25*UNIT)
        self.assertEqual(self.balance(self.cash), 868_500_000)
        # Borsh suffix after volume: fees, revision, outcome, review_until, distributed.
        state = self.vm.get_account(self.market).data
        self.assertEqual(int.from_bytes(state[-42:-26], "little"), 150*UNIT)
        self.settle(outcome)
        team = 0 if outcome == 2 else outcome
        def distribute(destination, success):
            self.call(self.trader, bytes([10]), [self.vault, self.platform, destination, TOKEN], success)
        if outcome != 2:
            distribute(self.team_cash[1-team], False)
        distribute(self.team_cash[team], True)
        distribute(self.team_cash[team], False)
        self.assertEqual(self.balance(self.team_cash[team]), 0 if outcome == 2 else 750_000)
        for side in range(2):
            amount = self.balance(self.positions[side])
            before = self.balance(self.cash)
            self.call(self.trader, pack("<BBQ", 9, side, amount),
                      [self.vault, self.cash, self.mints[side], self.positions[side], TOKEN])
            payout = amount//2 if outcome == 2 else amount if outcome == side else 0
            self.assertEqual(self.balance(self.cash), before + payout)
        if outcome == 2:
            self.call(self.trader, bytes([12]), [self.receipt], False)
        before = self.balance(self.cash)
        refund = [self.vault, self.cash, self.receipt, TOKEN]
        self.call(self.trader, bytes([11]), refund, outcome == 2)
        self.assertEqual(self.balance(self.cash)-before, 1_500_000 if outcome == 2 else 0)
        self.call(self.trader, bytes([11]), refund, False)
        self.assertLessEqual(self.balance(self.vault), 2 if outcome == 2 else 0)
        self.call(self.trader, bytes([12]), [self.receipt])
        self.assertIsNone(self.vm.get_account(self.receipt))

    def test_opposing_traders_settle_one_fixture(self):
        other = Keypair()
        self.vm.airdrop(other.pubkey(), 10**9)
        other_cash = self.account(self.currency, other.pubkey(), 1000 * UNIT)
        other_no = self.account(self.mints[1], other.pubkey(), 0)
        other_fees = self.pda(b"fees", bytes(self.market), bytes(other.pubkey()))
        self.trade(0, True, 10 * UNIT, 1)
        self.call(other, pack("<BBQQq", 4, 1, 10 * UNIT, 1, self.cutoff),
                  [self.vault, other_cash, self.mints[1], other_no, other_fees, SYSTEM, TOKEN])
        self.assertEqual(self.balance(self.cash), 989_900_000)
        self.assertEqual(self.balance(other_cash), 989_900_000)
        yes, no = self.balance(self.positions[0]), self.balance(other_no)
        self.assertGreater(yes, 0)
        self.assertGreater(no, 0)
        self.settle(1)
        self.call(self.creator, bytes([10]), [self.vault, self.platform, self.team_cash[1], TOKEN])
        self.assertEqual(self.balance(self.team_cash[1]), 100_000)
        self.call(self.trader, pack("<BBQ", 9, 0, yes),
                  [self.vault, self.cash, self.mints[0], self.positions[0], TOKEN])
        claim = [self.vault, other_cash, self.mints[1], other_no, TOKEN]
        self.call(other, pack("<BBQ", 9, 1, no), claim)
        self.call(other, pack("<BBQ", 9, 1, no), claim, success=False)
        self.assertEqual(self.balance(self.cash), 989_900_000)
        self.assertEqual(self.balance(other_cash), 989_900_000 + no)
        self.assertEqual(self.balance(other_no), 0)
        self.assertEqual(self.balance(self.vault), 0)

    def test_expired_quote_and_early_close(self):
        accounts = [self.vault, self.cash, self.mints[0], self.positions[0],
                    self.receipt, SYSTEM, TOKEN]
        now = self.vm.get_clock().unix_timestamp
        self.call(self.trader, pack("<BBQQq", 4, 0, UNIT, 1, now-1), accounts, False)
        self.call(self.trader, bytes([3]), success=False)
        self.trade(0, True, UNIT, 1)
        self.call(self.creator, bytes([3]))
        self.call(self.creator, bytes([1]), success=False)
        self.trade(0, True, UNIT, 1, False)

    def test_transfer_and_holder_claim(self):
        self.trade(0, True, 100*UNIT, 1)
        recipient = Keypair()
        self.vm.airdrop(recipient.pubkey(), 10**9)
        received = self.account(self.mints[0], recipient.pubkey(), 0)
        cash_out = self.account(self.currency, recipient.pubkey(), 0)
        keys = [AccountMeta(self.positions[0], False, True), AccountMeta(received, False, True),
                AccountMeta(self.trader.pubkey(), True, False)]
        transfer = Instruction(TOKEN, pack("<BQ", 3, 10*UNIT), keys)
        tx = Transaction.new_signed_with_payer([transfer], self.trader.pubkey(),
                                               [self.trader], self.vm.latest_blockhash())
        self.assertNotIsInstance(self.vm.send_transaction(tx), FailedTransactionMetadata)
        self.settle(0)
        redeem = pack("<BBQ", 9, 0, 10*UNIT)
        self.call(recipient, redeem, [self.vault, cash_out, self.mints[0], received, TOKEN])
        self.assertEqual(self.balance(cash_out), 10*UNIT)
        self.call(recipient, redeem, [self.vault, cash_out, self.mints[0], received, TOKEN], False)


    def test_equal_lineup_claims(self):
        members = [self.creator, self.reviewer, self.trader]
        fixture, team = bytes([82])*16, bytes([1])*16
        self.market = self.pda(b"market", bytes(self.creator.pubkey()), fixture)
        leaves = [sha256(bytes([0,i])+bytes(k.pubkey())).digest() for i,k in enumerate(members)]
        pair = lambda a,b: sha256(bytes([1])+a+b).digest()
        left, right = pair(*leaves[:2]), pair(leaves[2],leaves[2])
        authority = self.pda(b"lineup", bytes(self.market), team, bytes([3]), pair(left,right))
        pot = self.account(self.currency, authority, 0)
        self.vault = self.account(self.currency, self.market, 0)
        self.mints = [self.mint(self.market) for _ in range(2)]
        self.positions = [self.account(m,self.trader.pubkey(),0) for m in self.mints]
        self.receipt = self.pda(b"fees",bytes(self.market),bytes(self.trader.pubkey()))
        tournament = bytes([84])*16
        pool = self.pda(b"prizes",bytes(self.creator.pubkey()),tournament)
        prize = self.account(self.currency,pool,0)
        self.call(self.creator,bytes([13])+tournament+pack("<5H",*([2000]*5))+bytes(self.reviewer.pubkey()),
                  [self.currency,prize,SYSTEM],target=pool)
        terms=fixture+team+bytes([2])*16+bytes(authority)+bytes(Pubkey.new_unique())+bytes(self.reviewer.pubkey())+pack("<qIHH",self.cutoff,30,100,5000)
        self.call(self.creator,bytes([14])+terms+pack("<Q",100*UNIT),[self.currency,self.platform,self.vault,*self.mints,SYSTEM,TOKEN,pool])
        self.call(self.creator,bytes([1]))
        self.trade(0,True,10*UNIT+200,1)
        self.settle(0)
        proofs=[[leaves[1],right],[leaves[0],right],[leaves[2],left]]
        cash=[self.account(self.currency,m.pubkey(),0) for m in members]
        def claim(i, signer=None, proof=None, dest=None, success=True):
            data=pack("<BBBI",16,3,i,2)+b"".join(proof or proofs[i])
            self.call(signer or members[i],data,[authority,pot,dest or cash[i],SYSTEM,TOKEN],success)
        claim(0,success=False)
        self.call(self.trader,bytes([10]),[self.vault,self.platform,pot,TOKEN,pool,prize])
        self.assertEqual(self.balance(prize),5000)
        self.assertEqual(self.balance(pot),45001)
        claim(0,signer=self.reviewer,success=False)
        claim(0,proof=proofs[1],success=False)
        claim(0,dest=cash[1],success=False)
        for i in [2,0,1]:
            claim(i)
            claim(i,success=False)
        self.assertEqual([self.balance(c) for c in cash],[15001,15000,15000])
        self.assertEqual(self.balance(pot),0)

    def test_tournament_grand_prize(self):
        tournament = bytes([9])*16
        pool = self.pda(b"prizes", bytes(self.creator.pubkey()), tournament)
        vault = self.account(self.currency, pool, 0)
        weights = [4000, 2500, 1750, 1000, 750]
        create = bytes([13]) + tournament + pack("<5H", *weights) + bytes(self.reviewer.pubkey())
        self.call(self.creator, create, [self.currency, vault, SYSTEM], target=pool)
        owners = [Keypair().pubkey() for _ in weights]
        destinations = [self.account(self.currency, wallet, 0) for wallet in owners]
        placements = b"".join(bytes([rank])*16 for rank in range(1,6))
        payout = bytes([15]) + bytes([8])*16 + placements + b"".join(map(bytes, owners))
        accounts = [self.reviewer.pubkey(), vault, *destinations, TOKEN]
        def pay(success, instruction=payout, recipients=accounts, reviewer=True):
            self.call(self.creator, instruction, recipients, success, target=pool,
                      cosigner=self.reviewer if reviewer else None)

        # Distinct fixtures pay the YES winner, the NO winner, and a void respectively.
        teams = [Pubkey.new_unique(), Pubkey.new_unique()]
        team_cash = [self.account(self.currency, wallet, 0) for wallet in teams]
        for index, outcome in enumerate((0, 1, 2)):
            fixture = bytes([10+index])*16
            self.market = self.pda(b"market", bytes(self.creator.pubkey()), fixture)
            self.vault = self.account(self.currency, self.market, 0)
            self.mints = [self.mint(self.market) for _ in range(2)]
            self.positions = [self.account(m, self.trader.pubkey(), 0) for m in self.mints]
            self.receipt = self.pda(b"fees", bytes(self.market), bytes(self.trader.pubkey()))
            self.cutoff = self.vm.get_clock().unix_timestamp + 60
            terms = (fixture + placements[:32] + b"".join(map(bytes, teams))
                     + bytes(self.reviewer.pubkey()) + pack("<qIHH", self.cutoff, 10, 100, 5000))
            self.call(self.creator, bytes([14])+terms+pack("<Q", 100*UNIT),
                      [self.currency, self.platform, self.vault, *self.mints, SYSTEM, TOKEN, pool])
            self.call(self.creator, bytes([1]))
            self.trade(0, True, 10*UNIT + 2000, 1)
            pay(False)
            self.settle(outcome)
            winner = team_cash[outcome % 2]
            base = [self.vault, self.platform, winner, TOKEN]
            self.call(self.trader, bytes([10]), base, False)
            self.call(self.trader, bytes([10]), base+[pool, self.cash], False)
            self.call(self.trader, bytes([10]), base+[pool, vault])
            self.call(self.trader, bytes([10]), base+[pool, vault], False)
        self.assertEqual([self.balance(a) for a in team_cash], [45009, 45009])
        total = self.balance(vault)
        self.assertEqual(total, 10002)
        pay(False, reviewer=False)
        pay(False, recipients=[*accounts[:-2], destinations[0], TOKEN])
        self.assertEqual(self.balance(vault), total)
        # A shorter account list must not omit any signed, nonzero recipient.
        pay(False, recipients=[*accounts[:-2], TOKEN])
        # Conversely, a zero wallet in an active slot cannot get a payout.
        pay(False, instruction=payout[:-32]+bytes(32))
        self.assertEqual(self.balance(vault), total)
        pay(True)
        amounts = [total*w//10000 for w in weights]
        amounts[0] = total-sum(amounts[1:])
        self.assertEqual([self.balance(a) for a in destinations], amounts)
        self.assertEqual(self.balance(vault), 0)
        pay(False)

    def test_yes(self):
        self.scenario(0)

    def test_no(self):
        self.scenario(1)

    def test_void(self):
        self.scenario(2)


if __name__ == "__main__":
    unittest.main()
