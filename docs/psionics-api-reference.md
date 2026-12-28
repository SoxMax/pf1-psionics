# PF1-Psionics API Reference (1.0)

Targets PF1 12.x on Foundry 14. Everything here is available to macros and other modules.

## Entry points

Everything hangs off the actor (`ActorPF`):

| Property | Meaning |
|----------|---------|
| `actor.psionics.powerPoints` | Power point pool helper (below) |
| `actor.psionics.focus` | Psionic focus helper (below) |
| `actor.system.psionics.activeEnergy` | Active energy type key (`cold`, `electricity`, `fire`, `sonic`; `cold` by default), set on the Psionics tab; in roll data as `@psionics.activeEnergy` |
| `actor.psionics.manifesters` | Manifester models by identifier (prepared: `cl.total`, `concentration.total`, ...); the items are in `actor.itemTypes["pf1-psionics.manifester"]` |

Item types are namespaced: `pf1-psionics.power` and `pf1-psionics.manifester`. Their data model
classes are `CONFIG.Item.dataModels["pf1-psionics.power"]` and `CONFIG.Item.dataModels["pf1-psionics.manifester"]`.

## Power points

Stored in actor flags (`flags.pf1-psionics.powerPoints.{current,temporary}`); the maximum is derived
from manifesters and buffs and is never stored. Temporary points are spent first.

| `actor.psionics.powerPoints` | Description |
|---|---|
| `spend(n)` | Spend `n` (temporary first); resolves false if too few |
| `canSpend(n)` | Enough available points? |
| `add(n)` | Add to current (gains stop at the maximum; never lowers a current above it; never below 0) |
| `addTemporary(n)` | Add temporary points |
| `setCurrent(n)` / `setTemporary(n)` | Set directly |
| `restore()` | Fill to maximum |
| `available/current/temporary/maximum` | Reads |

```javascript
const pp = canvas.tokens.controlled[0]?.actor?.psionics.powerPoints;
if (pp?.canSpend(5)) await pp.spend(5);
```

Resting (`actor.performRest()`) refills power points and focus.

## Psionic focus

Characters with a power point maximum have one focus (more through buffs targeting "Psionic Focus").

| `actor.psionics.focus` | Description |
|---|---|
| `isFocused`, `canExpend()` | Is a focus available to spend |
| `expend()` | Spend focus; resolves false when unfocused |
| `gain()` | Regain focus; resolves false when already full |
| `restore()` | Fill to maximum |
| `current/maximum` | Reads |

## Manifesters and rolls

A manifester item is one manifesting class. Its model (`manifester.system`) exposes:

- `rollCasterLevel({ event, token })` and `rollConcentration({ event, token })`: manifester level
  and concentration checks, posted to chat.

Consumers can hook the rolls exactly like PF1's spellcasting-profile rolls, with the manifester as
the second argument:

| Hook | Arguments | Notes |
|------|-----------|-------|
| `pf1.roll.cl.configure` | `(actor, manifester, rollOptions)` | Return `false` to cancel |
| `pf1.roll.cl` | `(actor, manifester, result)` | After the roll |
| `pf1.roll.concentration.configure` | `(actor, manifester, rollOptions)` | Return `false` to cancel |
| `pf1.roll.concentration` | `(actor, manifester, result)` | After the roll |

## Using powers and augments

Powers are used through PF1's normal `item.use()`. Augments are PF1 action conditionals marked as
augments (`flags.pf1-psionics.augments.<conditionalId>`: `cost`, `maxUses`, `requiresFocus`,
notes). Per use, the count of each augment is available:

- as `@augments.<tag>` in every action formula (damage, DC, duration, charges, notes, `@Apply` links);
  `@augment.totalCost` is the summed PP cost;
- on the chat message as `message.flags["pf1-psionics"].augments` (`{ tag: count }`), which also
  feeds `message.getRollData().augments`, so `@Apply[...;level=@augments.amplify]` links resolve.

To set counts from code with the dialog skipped, hook `pf1.action.init` and call
`setAugmentCount(actionUse, conditionalId, count)` from `scripts/action/action-use.mjs` (this is
what the Quench tests do).

## Buff targets

Registered in `pf1.config.buffTargets`: `pf1-psionics.powerPoints`, `pf1-psionics.focus`,
`pf1-psionics.manifesterLevel`, `pf1-psionics.concentration`, `pf1-psionics.psionicDC`, and
per-discipline
`pf1-psionics.discipline.<discipline>.{dc,cl}` (not for psychoportation, which has no equivalent
school). Per-manifester `cl.manifester.<id>` and `concentration.manifester.<id>` appear in the
change target selector for actors that have the manifester; the context note selector offers
`pf1-psionics.cl.<id>` and `pf1-psionics.concentration.<id>` instead (read by that manifester's
CL and concentration rolls, along with `pf1-psionics.cl`, `pf1-psionics.concentration` and PF1's
`spell.cl.<id>` / `spell.concentration.<id>`). PF1's
own `cl` and `concentration` targets already reach manifesters (see
[Psionics-Magic-Transparency.md](Psionics-Magic-Transparency.md)).
