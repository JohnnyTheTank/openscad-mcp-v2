/** An error whose message is safe and useful to show to the model as a tool error. */
export class UserError extends Error {
  override name = "UserError";
}
