import importlib.util, json, os, subprocess, sys, tempfile, unittest

SCRIPT = os.path.join(os.path.dirname(__file__), '..', '..', 'scripts', 'publier_gtfs.py')


class TPublier(unittest.TestCase):
    def test_concurrent_additions_are_kept_and_build_is_replayed(self):
        with tempfile.TemporaryDirectory() as d:
            def git(*a):
                return subprocess.run(('git', '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false') + a,
                                      cwd=d, check=True, capture_output=True, text=True).stdout.strip()
            def commit(files, networks):
                os.makedirs(os.path.join(d, 'data', 'gtfs'), exist_ok=True)
                for name, content in files.items():
                    with open(os.path.join(d, 'data', 'gtfs', name), 'w') as f:
                        f.write(content)
                with open(os.path.join(d, 'data', 'gtfs', 'manifest.json'), 'w') as f:
                    json.dump({'networks': {k: {'file': k + '.zip', 'v': v} for k, v in networks.items()}}, f, indent=1)
                git('add', '-A')
                git('commit', '-q', '-m', 'x')
                return git('rev-parse', 'HEAD')
            git('init', '-q', '-b', 'main')
            start = commit({'a.zip': 'a1', 'b.zip': 'b1'}, {'a': 1, 'b': 1})
            built = commit({'a.zip': 'a2', 'b.zip': 'b2', 'n.zip': 'n1'}, {'a': 2, 'b': 2, 'n': 1})
            git('reset', '-q', '--hard', start)
            commit({'b.zip': 'b-main', 'c.zip': 'c1'}, {'a': 1, 'b': 9, 'c': 1})
            subprocess.run([sys.executable, '-I', os.path.abspath(SCRIPT), start, built], cwd=d, check=True, capture_output=True)
            with open(os.path.join(d, 'data', 'gtfs', 'manifest.json')) as f:
                nets = json.load(f)['networks']
            self.assertEqual({k: n['v'] for k, n in nets.items()}, {'a': 2, 'b': 9, 'n': 1, 'c': 1})
            for key, expected in {'a': 'a2', 'b': 'b-main', 'n': 'n1', 'c': 'c1'}.items():
                with open(os.path.join(d, 'data', 'gtfs', key + '.zip')) as f:
                    self.assertEqual(f.read(), expected)
                self.assertEqual(nets[key]['bytes'], len(expected))


if __name__ == '__main__':
    unittest.main()
