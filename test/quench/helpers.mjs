/** Documents created by tests, deleted by cleanupTestDocuments(). */
const created = [];

/**
 * Create a temporary character actor.
 * @param {object} [data] Extra actor data merged over the defaults.
 * @returns {Promise<any>} The created ActorPF.
 */
export async function createTestActor(data = {}) {
  const actor = /** @type {any} */ (await Actor.create({ name: "Quench Test Actor", type: "character", ...data }));
  created.push(actor);
  return actor;
}

/**
 * Create an item embedded in an actor.
 * @param {any} actor
 * @param {object} data Item data (name, type, system...).
 * @returns {Promise<any>} The created ItemPF.
 */
export async function createOwnedItem(actor, data) {
  const [item] = await actor.createEmbeddedDocuments("Item", [data]);
  return item;
}

/** Delete every actor created through createTestActor(). */
export async function cleanupTestDocuments() {
  while (created.length) {
    const doc = created.pop();
    if (game.actors.has(doc.id)) await doc.delete();
  }
}
