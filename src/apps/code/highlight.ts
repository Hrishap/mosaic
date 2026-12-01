import { BANNER, DEFAULT_LINE, type FileName } from "./fixtures";

export type View = { file: FileName; line: number };

export const openFile = (file: FileName): View => ({ file, line: DEFAULT_LINE[file] });
export const goToBanner = (): View => ({ file: BANNER.file, line: BANNER.line });
