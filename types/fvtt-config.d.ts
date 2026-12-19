import "fvtt-types/configuration";

// Scripts only run after Foundry has finished loading, so treat `game` as ready.
declare module "fvtt-types/configuration" {
  interface AssumeHookRan {
    setup: never;
    ready: never;
  }
}
