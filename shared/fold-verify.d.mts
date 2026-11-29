export interface SheetVerificationSource {
  pmid?: string;
  doi?: string;
  title: string;
  quote: string;
  retrieved: string;
}

export interface SheetVerificationCell {
  id: string;
  supported: boolean;
  sources: SheetVerificationSource[];
}
