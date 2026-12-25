export const providerByEnter = <Provider>(providers: readonly Provider[] | undefined) =>
  providers?.length === 1 ? providers[0] : undefined;
