# The benchmark drone (issue #1), in Python. Same logic as drone.lua.
# THINK, QUERIES and query() are set by the runtime before this runs.

prices = [712, 734, 757, 690, 866, 600, 820, 640]
costs = [22, 9, 14]
needs = [[2,3,3], [2,3,3], [8,0,0], [4,2,1], [6,0,2], [3,3,3], [5,1,1], [2,2,2]]


def cost(p):
    c = 0
    for k in range(3):
        c += needs[p][k] * costs[k]
    return c


def choose():
    bs, b = -32000, 0
    for p in range(8):
        s = prices[p] * 95 // 100 - cost(p)
        if s > bs:
            bs, b = s, p + 1
    return b


def think(me):
    if THINK == 1:
        me['best'] = choose()
    else:
        me['rounds'] += 1
    q = 0
    for k in range(1, QUERIES + 1):
        q += query(k)
    me['seen'] = q


def drone(id):
    me = {'id': id, 'cargo': 0, 'credits': 3000, 'rounds': 0, 'best': 0, 'seen': 0}
    while True:
        think(me)
        if me['cargo'] < 20:
            me['cargo'] += yield (1, 0)
        else:
            think(me); yield (2, 1)
            think(me); me['credits'] += yield (3, me['cargo'])
            me['cargo'] = 0
            think(me); yield (2, 0)


drones = [None]   # 1-based, like the other runtimes


def spawn(n):
    for _ in range(n):
        g = drone(len(drones))
        next(g)
        drones.append(g)


def step(ids, results, n):
    out = []
    for i in range(n):
        kind, arg = drones[ids[i]].send(results[i])
        out.append(kind)
        out.append(arg)
    return out


def wake(id, result):
    kind, arg = drones[id].send(result)
    return kind * 65536 + arg
