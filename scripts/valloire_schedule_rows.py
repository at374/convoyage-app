"""Expand only explicitly regular, reviewable staging patterns."""
def minutes(value):
    h,m=map(int,value.split(':'))
    if h<0 or not 0<=m<60:
        raise ValueError(value)
    return h*60+m

def clock(value):
    return f'{value//60:02d}:{value%60:02d}:00'

def rows(pattern):
    if pattern.get('stopLabelsRequireVisualCheck') or not pattern.get('stops'):
        return []
    count=len(pattern['stops'])
    def validate(row):
        values=list(map(minutes,row))
        if len(values)!=count or values!=sorted(values):
            raise ValueError('Invalid stop times')
        return values
    if 'publishedRows' in pattern:
        return [[clock(t) for t in validate(row)] for row in pattern['publishedRows']]
    if pattern.get('expandFrequency') is False:
        return []
    first,last=validate(pattern['first']),validate(pattern['last'])
    step=pattern['headwayMinutes']
    span=last[0]-first[0]
    if step<=0 or span<0 or span%step or any(b-a!=span for a,b in zip(first,last)):
        raise ValueError('Inconsistent frequency bounds')
    return [[clock(t+offset) for t in first] for offset in range(0,span+1,step)]
