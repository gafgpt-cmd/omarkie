import type { NumberToken } from "./fold-check.d.mts";
import type { EstudioSheet } from "./fold-format.d.mts";

export interface SheetNumberClaim {
  id: string;
  text: string;
  context: string;
  decisive: boolean;
  checkable: boolean;
  numbers: NumberToken[];
}

export declare function sheetNumberClaims(sheet: EstudioSheet): Map<string, SheetNumberClaim>;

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
