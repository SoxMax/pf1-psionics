/**
 * Minimal PF1 v12 and pf1-psionics type declarations.
 * Deliberately loose (`any` members); extend only as code needs them.
 */

declare const pf1: {
  documents: {
    ActorPF: any;
    ItemPF: any;
    [key: string]: any;
  };
  models: {
    components: {
      Action: any;
      Change: any;
      Conditional: any;
      ConditionalModifier: any;
    };
    item: {
      ActionItemModel: any;
      [key: string]: any;
    };
    abstract: {
      BaseItemModel: any;
      [key: string]: any;
    };
    [key: string]: any;
  };
  applications: {
    item: {
      SpellSheetPF: any;
      [key: string]: any;
    };
    actor: {
      CharacterSheetPF: any;
      NPCSheetPF: any;
      [key: string]: any;
    };
    abstract: {
      ItemSheetPF: any;
      [key: string]: any;
    };
    [key: string]: any;
  };
  dice: {
    d20Roll: (options: any) => Promise<any>;
    [key: string]: any;
  };
  config: {
    featTypes: Record<string, string>;
    featTypesPlurals: Record<string, string>;
    traitTypes: Record<string, string>;
    creatureSubtypes: Record<string, string>;
    psionics: Record<string, any>;
    [key: string]: any;
  };
  [key: string]: any;
};

declare class RollPF extends Roll {
  static safeRollSync(formula: string, data?: Record<string, any>): { total: number };
}

declare const libWrapper: {
  register: (moduleId: string, target: string, fn: (...args: any[]) => any, type?: string) => number;
  [key: string]: any;
};
