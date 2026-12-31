export class DurableObject<TEnv = unknown> {
  constructor(
    protected ctx: unknown,
    protected env: TEnv,
  ) {}
}
