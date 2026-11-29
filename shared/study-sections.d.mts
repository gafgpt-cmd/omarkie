export interface StudySection {
  key: string;
  text: string | null;
  line: number;
}

export declare function studySections(markdown: string): StudySection[];
export declare function studyMemory(vault: string, note: string): string;
