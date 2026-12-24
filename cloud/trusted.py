"""Handwritten baseline. Keep a private map of unclaimed supplies across turns."""


def decide(state, memory):
    me = state["self"]
    zone = state["zone"]

    def distance(target):
        return abs(target["x"] - me["x"]) + abs(target["y"] - me["y"])

    if me["medkits"] and me["hp"] <= 55:
        return {"type": "heal"}

    nearby = sorted(state["visible"], key=lambda bot: (distance(bot), bot["hp"], bot["id"]))
    reach = 4 if me["weapon"] else 1
    if nearby and distance(nearby[0]) <= reach:
        return {"type": "attack", "target": nearby[0]["id"]}

    remembered = [p for p in memory.get("loot", []) if distance(p) > 6]
    memory["loot"] = (remembered + state["loot"])[:32]
    useful = [p for p in memory["loot"] if
              (p["type"] == "weapon" and not me["weapon"]) or
              (p["type"] == "armor" and not me["armor"]) or
              (p["type"] == "medkit" and not me["medkits"])]
    goal = zone
    if distance(zone) < zone["radius"]:
        if useful and (not nearby or not me["weapon"]):
            goal = min(useful, key=distance)
        elif nearby:
            goal = nearby[0]

    occupied = {(p["x"], p["y"]) for p in nearby}
    steps = {"N": (0, -1), "E": (1, 0), "S": (0, 1), "W": (-1, 0)}
    choices = []
    for direction, (dx, dy) in steps.items():
        x, y = me["x"] + dx, me["y"] + dy
        if (x, y) in occupied or not (0 <= x < state["size"] and 0 <= y < state["size"]):
            continue
        risk = (x - zone["x"]) ** 2 + (y - zone["y"]) ** 2 > zone["radius"] ** 2
        choices.append((risk, abs(x - goal["x"]) + abs(y - goal["y"]), direction))
    return {"type": "move", "direction": min(choices)[2]} if choices else {"type": "wait"}
