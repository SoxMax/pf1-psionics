import { MODULE_ID } from "../const.mjs";
import { DISCIPLINE_TO_SCHOOL } from "../data/disciplines.mjs";
import { classLabel } from "../data/class-labels.mjs";

/** @type {any} */
let PowerModel;

const POWER_TYPE = `${MODULE_ID}.power`;
const HEADER_TEMPLATE = `modules/${MODULE_ID}/templates/power/power-header.hbs`;
const DEFAULT_CHARGE_FORMULA = "max(0, @sl * 2 - 1)";

const _loc = (/** @type {string} */ key) => game.i18n.localize(key);

/**
 * Load the power header template into Handlebars' cache. PF1's `renderCachedTemplate`
 * (used by `getDescription`) is synchronous and only reads that cache. Call from `init`.
 * @returns {Promise<any>}
 */
export function preloadPowerTemplates() {
  return foundry.applications.handlebars.loadTemplates([HEADER_TEMPLATE]);
}

/**
 * `pf1.action.message.configure`: PF1 removes the header description from the chat cards of
 * non-spell items. Put the power header back. The hook is synchronous, so the header is
 * rendered from the preloaded template with synchronously built data.
 *
 * Also adds the concentration / caster level check buttons chosen in the use dialog, as PF1 does
 * for spells (`templateData.concentrationCheck` / `casterLevelCheck`, filled only in PF1's spell
 * branch). PF1's button handlers roll through `item.system.getProfile()`, so the buttons are only
 * added for a power linked to a manifester.
 * @param {any} actionUse PF1 ActionUse
 */
export function onActionMessageConfigure(actionUse) {
  if (actionUse.item?.type !== POWER_TYPE) return;
  const templateData = actionUse.shared.templateData;
  if (!templateData) return;

  if (actionUse.item.system.getProfile()) {
    const config = actionUse.shared.config ?? {};
    templateData.concentrationCheck = config.concentration === true;
    templateData.casterLevelCheck = config.clCheck === true;
  }

  const labels = actionUse.item.getLabels({ actionId: actionUse.action?.id, rollData: actionUse.shared.rollData });
  templateData.headerDescription = pf1.utils.handlebars.renderCachedTemplate(HEADER_TEMPLATE, {
    system: actionUse.item.system,
    labels,
    learnedAt: {},
    chatcard: true,
  });
}

/**
 * @param {any} message ChatMessage
 * @returns {boolean} whether the message is a card of an owned power linked to a manifester
 */
function isOwnedLinkedPowerCard(message) {
  const item = message?.itemSource;
  return item?.type === POWER_TYPE && item.isOwner && !!item.actor && !!item.system.getProfile();
}

/**
 * `getChatMessageContextOptions`: PF1's chat log offers concentration and caster level checks on
 * spell cards only (`isOwnedSpellCard`, type "spell"). Add the same two entries for power cards;
 * they roll through the linked manifester like PF1's entries roll through the spell's profile.
 * @param {any} _app ChatLog
 * @param {any[]} entries Context menu entries; extended in place
 */
export function onChatMessageContextOptions(_app, entries) {
  /** @type {(html: HTMLElement) => any} ChatMessagePF */
  const getMessage = (html) => game.messages.get(html.dataset.messageId);
  entries.push(
    {
      label: "PF1.Concentration.Check.Label",
      id: `${MODULE_ID}-roll-concentration`,
      icon: '<i class="fa-solid fa-brain context-icon pf1 concentration"></i>',
      visible: (/** @type {HTMLElement} */ html) => isOwnedLinkedPowerCard(getMessage(html)),
      onClick: (/** @type {Event} */ event, /** @type {HTMLElement} */ html) => {
        const message = getMessage(html);
        const manifester = message.itemSource.system.getProfile();
        manifester.system.rollConcentration({ messageId: message.id, reference: message.uuid, event });
      },
    },
    {
      label: "PF1.CasterLevel.Check",
      id: `${MODULE_ID}-roll-caster-level`,
      icon: '<i class="fa-solid fa-wand-magic-sparkles context-icon pf1 caster-level"></i>',
      visible: (/** @type {HTMLElement} */ html) => isOwnedLinkedPowerCard(getMessage(html)),
      onClick: (/** @type {Event} */ event, /** @type {HTMLElement} */ html) => {
        const message = getMessage(html);
        const manifester = message.itemSource.system.getProfile();
        manifester.system.rollCasterLevel({ messageId: message.id, reference: message.uuid, event });
      },
    },
  );
}

/**
 * Register the `Action.prototype.getDC` wrapper. Call from `init` (libWrapper is ready then).
 *
 * libWrapper justification: PF1 v12 `Action#getDC` has a spell branch (`item.type === "spell"`,
 * using the spellcasting profile's DC formula and the school bonus) and a generic branch that
 * is only `save.dc + dcBonus`. Powers hit the generic branch, so they would lose the manifester
 * DC formula and the discipline/universal DC bonuses. Roll data cannot fix it: the branch
 * evaluates `action.save.dc` itself and `Action#getRollData` stores its result in `rollData.dc`.
 * No hook, model method or schema entry is consulted. The wrapper only acts on powers and
 * returns everything else untouched; the computation lives in `PowerModel#getDC`. (libWrapper
 * requires a WRAPPER to chain, so the generic result is computed first and replaced for powers.)
 */
export function registerPowerDC() {
  libWrapper.register(
    MODULE_ID,
    "pf1.models.components.Action.prototype.getDC",
    function (/** @type {any} */ wrapped, /** @type {any[]} */ ...args) {
      const result = wrapped(...args);
      if (this.item?.type !== POWER_TYPE) return result;
      return this.item.system.getDC(args[0] ?? this.getRollData());
    },
    "WRAPPER",
  );
}

/**
 * Build the PowerModel class.
 *
 * PF1 classes only exist after the system's init, so the class cannot be
 * declared at module top level. Call this from the `init` hook; repeat calls
 * return the same class.
 *
 * Runtime base-class path: `pf1.models.item.abstract.ActionItemModel`
 * (the `abstract` namespace is exported from pf1's models/item/_module.mjs).
 *
 * @returns {any} PowerModel class
 */
export function definePowerModel() {
  if (PowerModel) return PowerModel;

  const ActionItemModel = pf1.models.item.abstract.ActionItemModel;

  PowerModel = class PowerModel extends ActionItemModel {
    /**
     * @internal
     */
    static metadata = Object.freeze({
      ...super.metadata,
      type: `${MODULE_ID}.power`,
      label: `TYPES.Item.${MODULE_ID}.power`,
    });

    static defineSchema() {
      const fields = foundry.data.fields;
      const optional = { required: false, initial: undefined };

      const validateKey = (/** @type {string} */ key) => {
        if (!/^[a-z][a-z0-9\s]+$/i.test(key)) {
          throw new Error("Key must not contain special characters");
        }
      };

      const schema = {
        // Powers have no changes, like spells
        ...super.defineSchema({ changes: false }),
        level: new fields.NumberField({ min: 0, max: 9, integer: true, nullable: false, initial: 1, required: true }),
        discipline: new fields.StringField({ blank: false, required: true, initial: "athanatism" }),
        // Same trait pattern as SpellModel.subschool / .descriptors
        subdiscipline: new fields.SetField(new fields.StringField({ blank: false, required: true }), { ...optional }),
        descriptors: new fields.SetField(new fields.StringField({ blank: false, required: true }), { ...optional }),
        display: new fields.SchemaField({
          auditory: new fields.BooleanField({ initial: false }),
          material: new fields.BooleanField({ initial: false }),
          mental: new fields.BooleanField({ initial: false }),
          olfactory: new fields.BooleanField({ initial: false }),
          visual: new fields.BooleanField({ initial: false }),
        }),
        manifestTime: new fields.SchemaField({
          value: new fields.NumberField({ min: 0, nullable: false, initial: 1 }),
          units: new fields.StringField({ blank: false, initial: "standard" }),
        }),
        learnedAt: new fields.SchemaField(
          {
            class: new fields.TypedObjectField(
              new fields.NumberField({ integer: true, min: 0, nullable: false, required: true }),
              { ...optional, validateKey },
            ),
          },
          { ...optional },
        ),
        manifester: new fields.StringField({ initial: "" }),
        pr: new fields.BooleanField({ initial: true }),
        modifiers: new fields.SchemaField({
          cl: new fields.NumberField({ integer: true, nullable: false, initial: 0 }),
          sl: new fields.NumberField({ integer: true, nullable: false, initial: 0 }),
        }),
        atWill: new fields.BooleanField({ initial: false }),
        // Item-level power point cost formula; actions have their own `uses.cost`. Same as SpellModel.
        uses: new fields.SchemaField(
          { cost: new pf1.models.fields.FormulaField({ ...optional }) },
          { ...optional },
        ),
      };

      // Powers don't have the following (same as SpellModel)
      delete schema.subType;
      delete schema.tag;

      return schema;
    }

    /**
     * Tolerates leftover 0.x data.
     */
    static migrateData(source, ...args) {
      // 0.x typo/spelling fixes
      if (source.manifestor !== undefined) {
        source.manifester ||= source.manifestor;
        delete source.manifestor;
      }
      if (source.display && "olefactory" in source.display) {
        source.display.olfactory ??= source.display.olefactory;
        delete source.display.olefactory;
      }
      // 0.x stored subdiscipline/descriptors as arrays or objects; SetField accepts arrays only
      for (const key of ["subdiscipline", "descriptors"]) {
        const value = source[key];
        if (value && !Array.isArray(value) && !(value instanceof Set) && typeof value === "object") {
          source[key] = [...(value.base ?? []), ...(value.custom ?? [])];
        }
        else if (typeof value === "string") {
          source[key] = value ? [value] : [];
        }
      }
      // 0.x level could be a string
      if (typeof source.level === "string") source.level = parseInt(source.level) || 0;

      return super.migrateData(source, ...args);
    }


    // GETTERS

    /**
     * Effective power level, with the level offset applied.
     * @type {number}
     */
    get effectiveLevel() {
      return this.level + (this.modifiers?.sl || 0);
    }

    /**
     * Effective manifester level, with the offset applied. Null when not linked to a manifester.
     * @type {number | null}
     */
    get casterLevel() {
      const manifester = this.getManifester();
      if (!manifester) return null;
      return manifester.cl.total + (this.modifiers?.cl || 0);
    }

    /** At-will powers cost nothing. @type {boolean} */
    get isCharged() {
      return !this.atWill;
    }

    /** @type {boolean} */
    get hasFiniteCharges() {
      if (this.atWill) return false;
      return this.getDefaultChargeCost() > 0;
    }

    /** Charges are the actor's power points. @type {number} */
    get charges() {
      if (this.atWill) return Infinity;
      return this.parent.actor?.psionics.powerPoints.available ?? 0;
    }

    /** @type {number} */
    get maxCharges() {
      if (this.atWill) return Infinity;
      return this.parent.actor?.psionics.powerPoints.maximum ?? 0;
    }

    /**
     * Power points are not prepared, so there is nothing to check here; the cost is
     * checked against the pool by the action.
     * @type {boolean}
     */
    get canUse() {
      return true;
    }

    // FUNCTIONS

    /**
     * The manifester this power is linked to.
     * @returns {any | null} ManifesterModel, or null (no actor, no link, or link not found)
     */
    getManifester() {
      if (!this.manifester) return null;
      return this.parent.actor?.system.psionics?.manifesters?.[this.manifester] ?? null;
    }

    /**
     * The linked manifester ITEM, under PF1's spell method name: PF1's chat card concentration and
     * caster level buttons call `item.system.getProfile().system.rollConcentration()` /
     * `.rollCasterLevel()`, which ManifesterModel provides. Every other PF1 caller is gated on
     * `item.type === "spell"`.
     * @returns {any | null} manifester item, or null (no actor, no link, or link not found)
     */
    getProfile() {
      if (!this.manifester) return null;
      return this.parent.actor?.itemTypes[`${MODULE_ID}.manifester`]
        ?.find((/** @type {any} */ item) => item.system.identifier === this.manifester) ?? null;
    }

    /**
     * Minimum power level and manifester level for an unlinked power, from `learnedAt`.
     * Same method as PF1's `SpellModel.getMinCLFromData`, except that classes not in
     * `pf1.config.classCasterType` count as high progression, and a power without
     * `learnedAt` uses its own level.
     * @returns {[number, number]} [sl, cl]
     */
    getMinimumLevels() {
      const tables = pf1.config.casterProgression.spellsPreparedPerDay.prepared;
      const learnedAt = Object.entries(this.learnedAt?.class ?? {});
      if (!learnedAt.length) learnedAt.push(["", this.level]);

      let sl = 9;
      let cl = 20;
      for (const [classId, level] of learnedAt) {
        sl = Math.min(sl, level);
        const progression = pf1.config.classCasterType[classId] || "high";
        const table = tables[progression] ?? tables.high;
        const index = table.findIndex((slots) => slots.length === level + 1);
        if (index >= 0) cl = Math.min(cl, index + 1);
      }
      return [sl, cl];
    }

    /**
     * Save DC: manifester DC formula + the action's own DC offset, plus the conditional DC bonus,
     * the universal DC bonus and the bonus of the equivalent spell school.
     * An unlinked power uses the minimum ability score for its level, as PF1 does for spells, plus
     * the action's DC offset (augment DC effects live there, unlike PF1 spells' fallback).
     * @param {Record<string, any>} rollData Action roll data (`action`, `dcBonus`, `magic`...)
     * @returns {number}
     */
    getDC(rollData) {
      const dcBonus = rollData.dcBonus ?? 0;
      const offset = rollData.action?.save?.dc;
      const manifester = this.getManifester();
      if (!manifester) {
        const [level] = this.getMinimumLevels(); // same level as the unlinked roll data `@sl`
        const offsetTotal = offset ? RollPF.safeRollSync(String(offset), rollData).total : 0;
        return 10 + level + Math.floor(level / 2) + offsetTotal + dcBonus;
      }

      let formula = manifester.dc.formula;
      if (offset) formula += ` + ${offset}`;

      const school = DISCIPLINE_TO_SCHOOL[this.discipline];
      const schoolBonus = school ? (rollData.magic?.school?.[school]?.dc ?? 0) : 0;
      const universalBonus = rollData.magic?.school?.all?.dc ?? 0;

      return RollPF.safeRollSync(formula, rollData).total + dcBonus + schoolBonus + universalBonus;
    }

    /**
     * Concentration DC, as PF1 spells.
     * @param {string} type Concentration check type, see `pf1.registry.actions.concentration`
     * @param {object} [options]
     * @returns {number}
     */
    getConcentrationDC(type = "defensive", options = {}) {
      const level = this.level || 0;
      const check = pf1.registry.actions.concentration.get(type);
      if (!check) throw new Error(`Unrecognized concentration check type: "${type}"`);
      // PF1 v12.0's SpellModel calls `check.resolveDC`, which does not exist; `evaluateDC` does.
      const roll = check.evaluateDC({ ...options, sl: level, damage: options.damage ?? 0 });
      return roll?.total ?? 0;
    }

    // SYSTEM FUNCTION OVERRIDES

    /** @inheritDoc */
    getRollData(options) {
      const result = super.getRollData(options);
      result.sl = this.effectiveLevel || 0;

      const manifester = this.getManifester();
      if (manifester) {
        manifester.augmentRollData(result);
        result.cl = this.casterLevel || 0;
        result.manifester = result.psionics?.manifesters?.[this.manifester];
      }
      else {
        const [sl, cl] = this.getMinimumLevels();
        result.sl = sl;
        result.cl = cl;
        result.ablMod = Math.floor(sl / 2);
      }

      // Discipline CL bonus of the equivalent spell school (PF1 adds this for spells in Action#getRollData)
      const school = DISCIPLINE_TO_SCHOOL[this.discipline];
      if (school) result.cl += result.magic?.school?.[school]?.cl ?? 0;

      return result;
    }

    // LIMITED USES

    /** @inheritDoc */
    getDefaultChargeFormula() {
      return this.uses?.cost || DEFAULT_CHARGE_FORMULA;
    }

    /**
     * Add (positive) or spend (negative) power points. Temporary points are spent first.
     * @param {number} value
     * @returns {Promise<any>} The item, or undefined when nothing was done
     */
    async addCharges(value) {
      if (this.atWill || !value) return;
      const powerPoints = this.parent.actor?.psionics.powerPoints;
      if (!powerPoints) return;

      if (value < 0) {
        const spent = await powerPoints.spend(-value);
        if (!spent) return; // not enough points; PF1 checks the cost first, so this is a race only
      }
      else await powerPoints.add(value);
      return this.parent;
    }

    // LABELS AND DESCRIPTION

    /**
     * Manifesting time, e.g. "Standard Action", "2 Full-Round Actions", "1 Minute".
     * Same wording as PF1's `parseActivationLabel`, but always from the standard activation types:
     * `manifestTime.units` holds those keys (see the power sheet), also under unchained action economy.
     * @returns {string}
     */
    getManifestTimeLabel() {
      const { value, units } = this.manifestTime ?? {};
      if (!units) return "";
      const label = _loc(pf1.config.abilityActivationTypes[units] ?? units);
      const plural = pf1.config.abilityActivationTypesPlurals[units];
      if (value > 1 && plural) return `${value} ${_loc(plural)}`;
      const showCount = ["minute", "hour", "action"].includes(units) && value;
      return showCount ? `${value} ${label}` : label;
    }

    /** @inheritDoc */
    getLabels(labels, options) {
      super.getLabels(labels, options);

      labels.level = _loc(pf1.config.psionics.powerLevels[this.level] ?? "");
      labels.discipline = _loc(pf1.config.psionics.disciplines[this.discipline] ?? this.discipline);
      labels.subdiscipline = pf1.utils.i18n.join([...(this.subdiscipline.names ?? [])]);
      labels.descriptors = pf1.utils.i18n.join([...(this.descriptors.names ?? [])], "conjunction", false);

      labels.manifestTime = this.getManifestTimeLabel();

      const displayLabels = pf1.config.psionics.displays;
      const displays = Object.keys(displayLabels).filter((key) => this.display[key]);
      labels.displays = displays.map((key) => _loc(displayLabels[key])).join(" ");

      // `sr` is also set: PF1 templates and notes read that key
      labels.pr = (this.pr ? _loc("PF1.Yes") : _loc("PF1.No")).toLocaleLowerCase();
      labels.sr = labels.pr;
    }

    /** @inheritDoc */
    async _getDescriptionData(options = {}) {
      const result = await super._getDescriptionData(options);

      // When the power is learned, by class
      result.learnedAt = {};
      const learnedAt = this.learnedAt?.class;
      if (learnedAt && Object.keys(learnedAt).length) {
        result.learnedAt.class = pf1.utils.i18n.join(
          Object.entries(learnedAt).map(([classId, level]) => `${classLabel(classId)} ${level}`),
        );
      }

      return result;
    }

    /**
     * @inheritDoc
     * @param {{chatcard?: boolean, data?: object, actionId?: string, rollData?: object, header?: boolean, body?: boolean, isolated?: boolean, placeholder?: boolean, container?: boolean}} [options]
     */
    async getDescription({
      chatcard = false,
      data = {},
      actionId,
      rollData,
      header = true,
      body = true,
      isolated = false,
      placeholder = true,
      container = true,
    } = {}) {
      let bodyContent = "";
      if (body) {
        bodyContent = this.description.value;
        if (!bodyContent?.length && placeholder) {
          bodyContent = `<p class='placeholder'>${_loc("PF1.NoDescription")}</p>`;
        }

        if (container) {
          const elem = document.createElement("section");
          elem.classList.add("description-body");
          elem.innerHTML = bodyContent;
          if (header) {
            elem.insertAdjacentHTML("afterbegin", `<h3 class="description-header">${_loc("PF1.Description")}</h3>`);
          }
          bodyContent = elem.outerHTML;
        }
      }

      let headerContent = "";
      if (header) {
        headerContent = pf1.utils.handlebars.renderCachedTemplate(HEADER_TEMPLATE, {
          ...data,
          ...(await this._getDescriptionData({ rollData, actionId, isolated })),
          chatcard: chatcard === true,
        });
      }

      return headerContent + bodyContent;
    }

    /** @inheritDoc */
    async getChatData(options) {
      const result = await super.getChatData(options);
      const commonProps = result.properties.find((/** @type {any} */ p) => p.id === "common").value;

      if (this.pr) commonProps.push({ text: _loc("PF1-Psionics.PowerResistance.Label") });

      if (this.isCharged) {
        commonProps.push({
          text: `${_loc("PF1-Psionics.PowerPoints.Plural")}: ${this.charges}/${this.maxCharges}`,
        });
      }

      return result;
    }

    // CHANGES

    /** @inheritDoc */
    getConditionalTargets(targets) {
      super.getConditionalTargets(targets);

      targets.push({
        id: "cl",
        label: _loc("PF1.CasterLevel.Label"),
        simple: true,
        sort: (targets.find((/** @type {any} */ e) => e.id === "dc")?.sort ?? 5_000) + 100, // After DC
      });

      // The charges target is the power point cost
      const charges = targets.find((/** @type {any} */ t) => t.id === "charges");
      if (charges) charges.label = _loc("PF1-Psionics.PowerPoints.Cost");
    }

    prepareBaseData() {
      super.prepareBaseData();

      this.subdiscipline ??= new Set();
      this.descriptors ??= new Set();
      this.learnedAt ??= {};
      this.learnedAt.class ??= {};
    }

    /**
     * PF1 wraps `descriptors` in a Trait ({base, standard, custom}) using spell descriptor labels.
     * Do the same for `subdiscipline` with psionic subdiscipline labels.
     */
    _prepareTraits() {
      super._prepareTraits();

      const labels = {};
      for (const [id, key] of Object.entries(pf1.config.psionics.subdisciplines)) {
        labels[id] = game.i18n.localize(key);
      }
      this.subdiscipline = new pf1.components.Trait(this.subdiscipline, labels);
    }
  };

  return PowerModel;
}
