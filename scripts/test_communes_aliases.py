import unittest
from build_communes_aliases import build, historical_aliases

def commune(code, name, kind="COM", parent=""):
    return {"COM":code,"LIBELLE":name,"TYPECOM":kind,"COMPARENT":parent,"DEP":code[:2]}

def event(date, old, name, new):
    return {"DATE_EFF":date,"COM_AV":old,"LIBELLE_AV":name,"COM_AP":new,"TYPECOM_AV":"COM","TYPECOM_AP":"COM"}

class AliasTests(unittest.TestCase):
    def test_delegated(self):
        rows = [commune("74010","Annecy"),commune("74268","Seynod","COMD","74010")]
        self.assertIn(("Seynod","74","74268","Annecy","74","74010"),build(rows))

    def test_successive_mergers(self):
        rows = [commune("01003","Final")]
        events = [event("1970-01-01","01001","Ancien","01002"),event("2017-01-01","01002","Intermediaire","01003")]
        self.assertIn(("Ancien","01","01001","Final","01","01003"),historical_aliases(rows,events))

    def test_split_is_not_guessed(self):
        rows = [commune("01002","Nord"),commune("01003","Sud")]
        events = [event("2017-01-01","01001","Ancien","01002"),event("2017-01-01","01001","Ancien","01003")]
        self.assertFalse(historical_aliases(rows,events))

    def test_missing_parent(self):
        self.assertFalse(build([commune("01001","Ancien","COMD","01002")]))

if __name__ == "__main__":
    unittest.main()
