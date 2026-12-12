"""Lecture de chaque source avant de reprendre les erreurs réseau transitoires."""
from concurrent.futures import ThreadPoolExecutor

def collect(rows, fetch, workers=10):
    items = list(enumerate(rows))
    results = [None] * len(items)
    for attempt in range(2):
        if not items:
            break
        pending = []
        with ThreadPoolExecutor(max_workers=workers) as pool:
            responses = pool.map(fetch, items)
            for item, response in zip(items, responses):
                index = item[0]
                if response.pop('_retry', False) and not attempt:
                    pending.append(item)
                response['attempts'] = attempt + 1
                results[index] = response
        print(f'Passe {attempt+1} : {len(items)} ressources, {len(pending)} à réessayer')
        items = pending
    return results
