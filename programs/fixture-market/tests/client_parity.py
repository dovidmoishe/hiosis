"""Execute transactions produced by the NestJS client against the compiled program."""

import base64
import json
import subprocess
import time
import unittest
from uuid import UUID
from struct import pack

from solders.instruction import AccountMeta, Instruction
from solders.pubkey import Pubkey
from solders.transaction import Transaction
from solders.transaction_metadata import FailedTransactionMetadata

from lifecycle import Fixture, PROGRAM, TOKEN, SYSTEM, UNIT, SO


class ClientParity(unittest.TestCase):
    def test_signed_standings_payout(self):
        for size in range(1, 6):
            with self.subTest(size=size):
                self.check_standings_payout(size)
        self.check_standings_payout(2, equal=True)

    def check_standings_payout(self, size, equal=False):
        f = Fixture("test_yes")
        f.setUp()
        tournament = bytes([42]) * 16
        pool = f.pda(b"prizes", bytes(f.creator.pubkey()), tournament)
        associated = Pubkey.from_string("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL")
        def cash(owner):
            return Pubkey.find_program_address([bytes(owner), bytes(TOKEN), bytes(f.currency)], associated)[0]

        vault = cash(pool)
        total = 500 if equal else 10002
        f.vm.set_account(vault, f.vm.get_account(f.account(f.currency, pool, total)))
        shares = [2000]*5 if equal else [4000, 2500, 1750, 1000, 750]
        f.call(f.creator, bytes([13]) + tournament + pack("<5H", *shares) + bytes(f.reviewer.pubkey()),
               [f.currency, vault, SYSTEM], target=pool)
        from solders.keypair import Keypair
        owners = [Keypair().pubkey() for _ in range(size)]
        api = SO.parents[4] / "apps/api"
        data = dict(mode="prize", program=str(PROGRAM), creator=str(f.creator.pubkey()), mint=str(f.currency),
                    fixture=str(UUID(int=22)), tournament=str(UUID(bytes=tournament)), wallets=list(map(str,owners)),
                    reviewer=str(f.reviewer.pubkey()), teams=[str(UUID(int=i+1)) for i in range(size)],
                    blockhash=str(f.vm.latest_blockhash()))
        result = json.loads(subprocess.check_output([api / "node_modules/.bin/tsx","test/market-svm-client.ts"],
                                                   cwd=api,input=json.dumps(data).encode()))
        tx = Transaction.from_bytes(base64.b64decode(result["tx"]))
        tx.sign([f.creator, f.reviewer], f.vm.latest_blockhash())
        res = f.vm.send_transaction(tx)
        self.assertNotIsInstance(res, FailedTransactionMetadata, str(res))
        expected = [total * weight // sum(shares[:size]) for weight in shares[:size]]
        expected[0] = total - sum(expected[1:])
        self.assertEqual(f.balance(vault), 0)
        self.assertEqual([f.balance(cash(owner)) for owner in owners], expected)
        f.vm.expire_blockhash()
        tx.sign([f.creator, f.reviewer], f.vm.latest_blockhash())
        self.assertIsInstance(f.vm.send_transaction(tx), FailedTransactionMetadata)
        self.assertEqual([f.balance(cash(owner)) for owner in owners], expected)

    def test_signed_client_transactions(self):
        f = Fixture("test_yes")
        f.setUp()
        f.advance(int(time.time()))
        fixture, tournament = bytes([31]) * 16, bytes([32]) * 16
        pool = f.pda(b"prizes", bytes(f.creator.pubkey()), tournament)
        market = f.pda(b"market", bytes(f.creator.pubkey()), fixture)
        f.call(
            f.creator,
            bytes([13])
            + tournament
            + pack("<5H", *([2000] * 5))
            + bytes(f.reviewer.pubkey()),
            [f.currency, f.account(f.currency, pool, 0), SYSTEM],
            target=pool,
        )
        teams = [bytes([21]) * 16, bytes([22]) * 16]
        wallets = [Pubkey.new_unique(), Pubkey.new_unique()]
        expiry = f.vm.get_clock().unix_timestamp + 600
        api = SO.parents[4] / "apps/api"
        associated = Pubkey.from_string("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL")
        def cash_ata(owner):
            return Pubkey.find_program_address([bytes(owner), bytes(TOKEN), bytes(f.currency)], associated)[0]

        # Install a funded treasury ATA in the isolated VM.
        treasury = cash_ata(f.creator.pubkey())
        f.vm.set_account(treasury, f.vm.get_account(f.platform))
        data = dict(mode="fund", program=str(PROGRAM), creator=str(f.creator.pubkey()), mint=str(f.currency),
                    fixture=str(UUID(bytes=fixture)), tournament=str(UUID(bytes=tournament)),
                    teams=[str(UUID(bytes=t)) for t in teams], wallets=list(map(str, wallets)),
                    reviewer=str(f.reviewer.pubkey()), expiry=str(expiry), blockhash=str(f.vm.latest_blockhash()))
        result = json.loads(subprocess.check_output([api / "node_modules/.bin/tsx", "test/market-svm-client.ts"],
                                                    cwd=api, input=json.dumps(data).encode()))
        funding = Transaction.from_bytes(base64.b64decode(result["tx"]))
        funding.partial_sign([f.creator], f.vm.latest_blockhash())
        before = f.balance(treasury)
        res = f.vm.send_transaction(funding)
        self.assertNotIsInstance(res, FailedTransactionMetadata, str(res))
        self.assertEqual(before - f.balance(treasury), 300 * UNIT)
        self.assertEqual(f.balance(cash_ata(market)), 300 * UNIT)
        self.assertIsInstance(f.vm.send_transaction(funding), FailedTransactionMetadata)
        self.assertEqual(before - f.balance(treasury), 300 * UNIT)
        mints = list(map(Pubkey.from_string, result["mints"]))
        trader = f.trader.pubkey()

        def ata(mint):
            return Pubkey.find_program_address(
                [bytes(trader), bytes(TOKEN), bytes(mint)], associated
            )[0]

        cash = ata(f.currency)
        create = Instruction(
            associated,
            bytes([1]),
            [
                AccountMeta(trader, True, True),
                AccountMeta(cash, False, True),
                AccountMeta(trader, False, False),
                AccountMeta(f.currency, False, False),
                AccountMeta(SYSTEM, False, False),
                AccountMeta(TOKEN, False, False),
            ],
        )
        transfer = Instruction(
            TOKEN,
            pack("<BQ", 3, 100 * UNIT),
            [
                AccountMeta(f.cash, False, True),
                AccountMeta(cash, False, True),
                AccountMeta(trader, True, False),
            ],
        )
        res = f.vm.send_transaction(
            Transaction.new_signed_with_payer(
                [create, transfer], trader, [f.trader], f.vm.latest_blockhash()
            )
        )
        self.assertNotIsInstance(res, FailedTransactionMetadata, str(res))
        for direction, side, gross in [
            ("buy", 0, 10 * UNIT + 5),
            ("buy", 1, 13 * UNIT + 7),
            ("sell", 0, UNIT + 3),
            ("sell", 1, 2 * UNIT + 3),
        ]:
            f.vm.expire_blockhash()
            data = dict(
                program=str(PROGRAM),
                creator=str(f.creator.pubkey()),
                mint=str(f.currency),
                trader=str(trader),
                blockhash=str(f.vm.latest_blockhash()),
                accounts={
                    str(a): base64.b64encode(f.vm.get_account(a).data).decode()
                    for a in [market, pool]
                },
                fixture=str(UUID(bytes=fixture)),
                tournament=str(UUID(bytes=tournament)),
                teams=[str(UUID(bytes=t)) for t in teams],
                wallets=list(map(str, wallets)),
                expiry=str(expiry),
                direction=direction,
                side=["yes", "no"][side],
                gross=str(gross),
            )
            balances = [cash, *map(ata, mints)]
            data["owners"] = {}
            for key in balances:
                account = f.vm.get_account(key)
                if account:
                    data["accounts"][str(key)] = base64.b64encode(account.data).decode()
                    data["owners"][str(key)] = str(account.owner)
            result = json.loads(
                subprocess.check_output(
                    [api / "node_modules/.bin/tsx", "test/market-svm-client.ts"],
                    cwd=api,
                    input=json.dumps(data).encode(),
                )
            )
            self.assertEqual(result["position"], {
                label: str(f.balance(key) if f.vm.get_account(key) else 0)
                for label, key in zip(["cash", "yes", "no"], balances)
            })
            pos = ata(mints[side])
            before = f.balance(pos) if f.vm.get_account(pos) else 0
            cash_before = f.balance(cash)
            tx = Transaction.from_bytes(base64.b64decode(result["tx"]))
            tx.sign([f.trader], f.vm.latest_blockhash())
            res = f.vm.send_transaction(tx)
            self.assertNotIsInstance(res, FailedTransactionMetadata, str(res))
            sign = 1 if direction == "buy" else -1
            self.assertEqual(f.balance(pos) - before, sign * int(result["tokens"]))
            self.assertEqual(cash_before - f.balance(cash), sign * int(result["cash"]))


        # Move both positions to a wallet that paid no fees. The buyer retains
        # the fee receipt even after its token accounts are empty.
        from solders.keypair import Keypair
        holder = Keypair()
        f.vm.airdrop(holder.pubkey(), 100_000_000)
        positions = []
        redeemable = 0
        for mint in mints:
            position = Pubkey.find_program_address(
                [bytes(holder.pubkey()), bytes(TOKEN), bytes(mint)], associated
            )[0]
            f.vm.set_account(position, f.vm.get_account(f.account(mint, holder.pubkey(), 0)))
            tokens = f.balance(ata(mint))
            move = Instruction(TOKEN, pack("<BQ", 3, tokens), [
                AccountMeta(ata(mint), False, True), AccountMeta(position, False, True),
                AccountMeta(trader, True, False)])
            res = f.vm.send_transaction(Transaction.new_signed_with_payer(
                [move], trader, [f.trader], f.vm.latest_blockhash()))
            self.assertNotIsInstance(res, FailedTransactionMetadata, str(res))
            positions.append(position)
            redeemable += tokens // 2

        f.call(f.creator, bytes([3]), target=market)
        f.call(f.creator, pack("<BBQ", 6, 2, 1), target=market)
        f.advance(expiry + 300)
        f.call(f.reviewer, pack("<BBQ", 8, 2, 1), target=market)
        receipt = f.pda(b"fees", bytes(market), bytes(trader))
        fees = int.from_bytes(f.vm.get_account(receipt).data, "little")
        self.assertGreater(fees, 0)
        for signer, expected in [(holder, redeemable), (f.trader, fees)]:
            keys = [market, pool, receipt, *positions, *map(ata, mints)]
            data.update(mode="claim", trader=str(signer.pubkey()),
                        blockhash=str(f.vm.latest_blockhash()),
                        accounts={str(k): base64.b64encode(f.vm.get_account(k).data).decode() for k in keys},
                        owners={str(k): str(f.vm.get_account(k).owner) for k in keys})
            claim = json.loads(subprocess.check_output(
                [api / "node_modules/.bin/tsx", "test/market-svm-client.ts"],
                cwd=api, input=json.dumps(data).encode()))
            self.assertEqual(int(claim["amount"]), expected)
            destination = cash_ata(signer.pubkey())
            before = f.balance(destination) if f.vm.get_account(destination) else 0
            tx = Transaction.from_bytes(base64.b64decode(claim["tx"]))
            tx.sign([signer], f.vm.latest_blockhash())
            res = f.vm.send_transaction(tx)
            self.assertNotIsInstance(res, FailedTransactionMetadata, str(res))
            self.assertEqual(f.balance(destination) - before, expected)
            f.vm.expire_blockhash()
            tx.sign([signer], f.vm.latest_blockhash())
            self.assertIsInstance(f.vm.send_transaction(tx), FailedTransactionMetadata)
        self.assertEqual([f.balance(p) for p in positions], [0, 0])
        self.assertEqual(int.from_bytes(f.vm.get_account(receipt).data, "little"), 0)


if __name__ == "__main__":
    unittest.main(defaultTest="ClientParity")
