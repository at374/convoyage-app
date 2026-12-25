"""L'horaire suisse change d'identifiant chaque mi-décembre : échouer avant qu'il n'expire sans bruit."""
import datetime
import pathlib
import re
import unittest

SOURCE = (pathlib.Path(__file__).resolve().parents[2] / 'scripts' / 'build_regional_gtfs.py').read_text(encoding='utf-8')


class HoraireSuisse(unittest.TestCase):
    def test_annee_horaire_encore_valide(self):
        fin = re.search(r"MOBILITYDATA_FEED_VALIDE_JUSQU_AU = '(\d{4}-\d{2}-\d{2})'", SOURCE).group(1)
        self.assertGreaterEqual(datetime.date.fromisoformat(fin), datetime.date.today(),
                                "Horaire suisse expiré : mettre à jour MOBILITYDATA_FEED_ID (nouvelle année).")

    def test_adresses_suisses_de_la_meme_annee(self):
        annee = re.search(r"MOBILITYDATA_FEED_VALIDE_JUSQU_AU = '(\d{4})", SOURCE).group(1)
        self.assertEqual(set(re.findall(r'dataset/timetable-(\d{4})-gtfs2020', SOURCE)), {annee})


if __name__ == '__main__':
    unittest.main()
