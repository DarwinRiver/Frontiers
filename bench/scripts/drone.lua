-- The benchmark drone (issue #1), in Lua. The same logic is in drone.js and
-- drone.py. Each drone is a coroutine: an action (mine, travel, sell) yields
-- to the engine and returns its result when the engine has finished it.
-- THINK (0 light, 1 medium) and QUERIES (host calls per decision) are set
-- by the runtime before this file runs.

prices = {712, 734, 757, 690, 866, 600, 820, 640}
costs = {22, 9, 14}
needs = {{2,3,3}, {2,3,3}, {8,0,0}, {4,2,1}, {6,0,2}, {3,3,3}, {5,1,1}, {2,2,2}}

local yield = coroutine.yield

local function cost(p)
  local c = 0
  for k = 1, 3 do c = c + needs[p][k] * costs[k] end
  return c
end

-- Medium thinking: score 8 products, pick the best (score.lua, Ex Machinis)
local function choose()
  local bs, b = -32000, 0
  for p = 1, 8 do
    local s = prices[p] * 95 // 100 - cost(p)
    if s > bs then bs, b = s, p end
  end
  return b
end

local function think(me)
  if THINK == 1 then me.best = choose() else me.rounds = me.rounds + 1 end
  local q = 0
  for k = 1, QUERIES do q = q + query(k) end
  me.seen = q
end

function drone(id)
  local me = {id = id, cargo = 0, credits = 3000, rounds = 0, best = 0, seen = 0}
  while true do
    think(me)
    if me.cargo < 20 then
      me.cargo = me.cargo + yield(1, 0)          -- mine: returns units mined
    else
      think(me); yield(2, 1)                     -- travel to the station
      think(me); me.credits = me.credits + yield(3, me.cargo)  -- sell
      me.cargo = 0
      think(me); yield(2, 0)                     -- travel back
    end
  end
end

-- One company's drones, all in this Lua state (one state per company)
local drones = {}
local create, resume = coroutine.create, coroutine.resume

function spawn(n)
  for i = 1, n do
    local co = create(drone)
    resume(co, #drones + 1)      -- runs to its first action (discarded)
    drones[#drones + 1] = co
  end
end

-- Wakes the drones whose actions finished, with their results; returns
-- their next actions as a flat list kind1, arg1, kind2, arg2, ...
function step(ids, results, n)
  local out = {}
  for i = 1, n do
    local ok, kind, arg = resume(drones[ids[i]], results[i])
    if not ok then error(kind) end
    out[2 * i - 1] = kind
    out[2 * i] = arg
  end
  return out
end

-- The same, one drone at a time (to measure what batching saves)
function wake(id, result)
  local ok, kind, arg = resume(drones[id], result)
  if not ok then error(kind) end
  return kind * 65536 + arg
end
