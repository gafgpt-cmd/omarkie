export interface StudyPlaylistItem {
  id: string;
  line: number;
  done: boolean;
  title: string;
  section: string;
  note: string | null;
}

export function parseStudyPlaylist(markdown: string): StudyPlaylistItem[];
export function togglePlaylistLine(markdown: string, lineNumber: number, done: boolean): { changed: boolean; markdown: string };
