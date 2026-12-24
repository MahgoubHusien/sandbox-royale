"""Handwritten baseline. Search short routes using only this fighter's view."""


def distance(x, y, target):
    return abs(x - target["x"]) + abs(y - target["y"])


def decide(state, memory):
    me, zone = state["self"], state["zone"]
    x, y = me["x"], me["y"]
    enemies = state["visible"]
    # Refresh the visible area even when healing or attacking.
    unseen = [p for p in memory.get("loot", []) if distance(x, y, p) > 6]
    memory["loot"] = (state["loot"] + unseen)[:32]
    memory["expanded"] = 0

    if me["medkits"] and me["hp"] <= 55:
        return {"type": "heal"}

    reach = 4 if me["weapon"] else 1
    targets = [p for p in enemies if distance(x, y, p) <= reach]
    if targets:
        target = min(targets, key=lambda p: (p["hp"] + p["armor"], p["id"]))
        return {"type": "attack", "target": target["id"]}

    inventory = {"weapon": me["weapon"], "armor": me.get("armor"), "medkit": me["medkits"]}
    items = [p for p in memory["loot"] if not inventory[p["type"]]]
    rewards = {"weapon": 36, "armor": 24, "medkit": 16}
    occupied = {(p["x"], p["y"]) for p in enemies}
    steps = {"N": (0, -1), "E": (1, 0), "S": (0, 1), "W": (-1, 0)}

    # Freeze visible enemies and the known circle for this estimate. Replan
    # after every step. Never sample the seed or the referee's hidden board.
    def score(px, py, depth, cost, seen, first):
        memory["expanded"] += 1
        outside = (px - zone["x"]) ** 2 + (py - zone["y"]) ** 2 > zone["radius"] ** 2
        if outside:
            cost += 50
        for enemy in enemies:
            if distance(px, py, enemy) <= (4 if enemy["weapon"] else 1):
                cost += 12

        # Stop at a pickup or an attack opportunity. Both change the next decision.
        pickup = max((rewards[p["type"]] for p in items if distance(px, py, p) == 0), default=0)
        if pickup:
            return (cost - pickup, first)
        if any(distance(px, py, p) <= reach for p in enemies):
            return (cost - 20, first)

        goal = min((distance(px, py, p) for p in items), default=distance(px, py, zone))
        if outside:
            # Staying outside is worse than making progress toward safety.
            goal = distance(px, py, zone)
        best = (cost + 3 * goal, first)
        # Four moves without revisits expand at most 4 + 12 + 36 + 108 cells.
        if depth < 4:
            for direction, (dx, dy) in steps.items():
                nx, ny = px + dx, py + dy
                if not (0 <= nx < state["size"] and 0 <= ny < state["size"]):
                    continue
                if (nx, ny) in occupied or (nx, ny) in seen:
                    continue
                best = min(best, score(nx, ny, depth + 1, (cost if depth else 0) + 1,
                                       seen | {(nx, ny)}, first or direction))
        return best

    _, direction = score(x, y, 0, 0, {(x, y)}, "")
    return {"type": "move", "direction": direction} if direction else {"type": "wait"}
