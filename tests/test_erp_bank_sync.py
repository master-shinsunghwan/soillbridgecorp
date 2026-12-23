"""No SDK, network, real account or token required."""
from datetime import date
from pathlib import Path
import sys
import unittest
from types import SimpleNamespace as Obj
from unittest.mock import Mock, patch
from uuid import uuid4

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import erp_bank_sync as sync


class TestCollection(unittest.TestCase):
    def setUp(self):
        self.account = dict(book=str(uuid4()),bank="0003",number="000000000000")
        self.service = Mock()
        self.service.requestJob.return_value = "0"*18
        self.service.getJobState.return_value = Obj(jobState="3",errorCode=1)
        self.start = date(2026,2,1)
        self.end = date(2026,2,7)

    def page(self, index, incoming="1000", outgoing="0"):
        line = Obj(tid=str(index),trdt="20260201113000",trdate="20260201",accIn=incoming,
                   accOut=outgoing,remark1="테스트 123-4567-8901")
        return Obj(code=1,pageNum=index,pageCount=2,total=2,list=[line],
                   balance="2000",lastScrapDT="20260207135030")

    def read(self):
        return sync.read_job(self.service,"0000000000",self.account,self.start,self.end,pause=lambda _:None)

    def test_two_pages_and_mask(self):
        self.service.search.side_effect = [self.page(1),self.page(2,"0","2000")]
        stamp,balance,rows = self.read()
        self.assertEqual(balance,2000)
        self.assertEqual(stamp.date(),self.end)
        self.assertEqual([v[2] for v in rows.values()],[1000,-2000])
        self.assertNotIn("4567",str(rows))
        self.assertEqual(self.service.search.call_count,2)
        self.assertTrue(all(ref.startswith("PB18-") for ref in rows))

    def test_incomplete_or_duplicate(self):
        for attr,bad in [("total",3),("balance","3456"),("code",-1),("pageNum",1),("list",[]),
                         ("list",self.page(1).list),("list",self.page(2,"1000","1").list)]:
            second = self.page(2)
            setattr(second,attr,bad)
            self.service.search.side_effect = [self.page(1),second]
            with self.assertRaises(sync.Invalid):
                self.read()

    def test_delay_or_failure(self):
        for state in [Obj(jobState="3",errorCode=-1),Obj(jobState="2")]:
            self.service.getJobState.return_value=state
            with self.assertRaises(sync.Invalid):
                self.read()
        self.service.search.assert_not_called()

    def test_binding_and_disabled(self):
        for bank in ("0003","0004","0020","0081"):
            source = sync.binding(dict(self.account,bank=bank),"test")
            self.assertEqual(source[1],bank)
            self.assertNotIn(self.account["number"],str(source))
        with patch.dict(sync.os.environ,{},clear=True), self.assertRaises(sync.Invalid):
            sync.collect()
        with patch.dict(sync.os.environ,{"WORKHUB_BANK_MODE":"live","WORKHUB_ERP_STAGE":"isolated"}), self.assertRaises(sync.Invalid):
            sync.collect()

    def test_watch_is_explicit(self):
        with patch.object(sync,"collect",return_value=0) as collect, patch.dict(sync.os.environ,{"WORKHUB_BANK_INTERVAL_MINUTES":"30"}):
            with self.assertRaises(sync.Invalid):
                sync.run([])
            collect.assert_not_called()
            with patch.object(sync.time,"sleep",side_effect=KeyboardInterrupt) as delay, self.assertRaises(KeyboardInterrupt):
                sync.run(["--watch"])
            delay.assert_called_once_with(1800)
            collect.assert_called_once_with()


if __name__=="__main__":
    unittest.main()
