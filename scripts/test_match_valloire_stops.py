import unittest
from match_valloire_stops import match

class StopMatchingTests(unittest.TestCase):
    def test_accent_and_punctuation(self):
        schedule={'patterns':[{'stops':['Crêt de la Brive','Unknown']}]}
        osm={'elements':[{'type':'node','id':1,'lat':45.16,'lon':6.42,'tags':{'name':'Cret-de-la-Brive'}}]}
        result=match(schedule,osm)
        self.assertEqual(result['Crêt de la Brive']['status'],'review_required')
        self.assertEqual(result['Unknown']['status'],'unmatched')
        self.assertFalse(result['Crêt de la Brive']['approved'])
    def test_invalid_data(self):
        for data in ({},{'elements':[]},{'elements':'error'}):
            with self.assertRaises(ValueError):
                match({'patterns':[]},data)
    def test_multiple_candidates_not_approved(self):
        nodes=[{'type':'node','id':i,'lat':45.16,'lon':6.42,'tags':{'name':'Centre'}} for i in (1,2)]
        result=match({'patterns':[{'stops':['Centre']}]},{'elements':nodes})
        self.assertEqual(len(result['Centre']['candidates']),2)
        self.assertEqual(result['Centre']['status'],'review_required')
        self.assertFalse(result['Centre']['approved'])
    def test_platform_and_position_warning(self):
        nodes=[{'type':'node','id':1,'lat':45.16,'lon':6.42,'tags':{'name':'Centre','public_transport':'platform','fixme':'position'}},
               {'type':'node','id':2,'lat':45.16,'lon':6.42,'tags':{'name':'Centre','public_transport':'stop_position'}}]
        result=match({'patterns':[{'stops':['Centre']}]},{'elements':nodes})['Centre']
        self.assertTrue(result['candidates'][0]['platform'])
        self.assertEqual(result['candidates'][0]['positionWarning'],'position')
        self.assertFalse(result['candidates'][1]['platform'])
        self.assertEqual(result['status'],'review_required')
    def test_known_local_aliases_are_candidates_not_approvals(self):
        schedule={'patterns':[{'stops':['Cinéma','Hameau du Col','Les Choseaux-Ville Bas']}],
                  'candidateAliases':{'Cinéma':['Valloire Cinéma'],'Hameau du Col':['Le Col'],
                                      'Les Choseaux-Ville Bas':['Les Choseaux-Ville']}}
        nodes=[
          {'type':'node','id':10,'lat':45.164,'lon':6.427,'tags':{'name':'Valloire Cinéma','public_transport':'platform'}},
          {'type':'node','id':11,'lat':45.184,'lon':6.438,'tags':{'name':'Le Col','public_transport':'platform'}},
          {'type':'node','id':12,'lat':45.170,'lon':6.434,'tags':{'name':'Les Choseaux-Ville','public_transport':'platform'}}]
        result=match(schedule,{'elements':nodes})
        for name in ('Cinéma','Hameau du Col','Les Choseaux-Ville Bas'):
            self.assertEqual(result[name]['status'],'review_required')
            self.assertFalse(result[name]['approved'])
            self.assertEqual(result[name]['candidates'][0]['matchBasis'],'alias_candidate')

if __name__=='__main__':
    unittest.main()
