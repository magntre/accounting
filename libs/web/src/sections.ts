export interface Page {
  readonly path: string;
  readonly label: string;
  readonly permission: string;
}

export interface Section {
  readonly id: string;
  readonly label: string;
  readonly pages: readonly Page[];
}
