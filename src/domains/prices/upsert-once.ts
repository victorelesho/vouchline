const DUPLICATE_KEY = 11000;

/**
 * An upsert that survives two requests (or two instances) inserting the same row at the same moment: the one
 * that loses hits the unique index, and runs again as an update of the row the winner just made.
 */
export async function upsertOnce(
  model: { updateOne(filter: object, update: object, options: object): PromiseLike<unknown> },
  filter: Record<string, unknown>,
  set: Record<string, unknown>,
): Promise<void> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      await model.updateOne(filter, { $set: set }, { upsert: true });
      return;
    } catch (error) {
      if ((error as { code?: number })?.code !== DUPLICATE_KEY || attempt === 1) throw error;
    }
  }
}
