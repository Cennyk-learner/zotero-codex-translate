import type { Language } from "./modules/language/types";

export type Status =
  | "queued"
  | "translating"
  | "success"
  | "failed"
  | "canceled";

export type TranslationTaskData = {
  pdfId: string;
  parentItemId?: number;
  parentItemTitle?: string;
  attachmentId: number;
  attachmentFilename: string;
  attachmentPath: string;
  targetLanguage: Language;
  translateModel: string;
  reasoningEffort: string;
  translateMode: string;
  dualMode: string;
  enhanceCompatibility: boolean;
  richTextTranslate: boolean;
  autoExtractGlossary: boolean;
  primaryFontFamily: string;
  layoutModel: string;
  layoutAddress: string;
  ocrWorkaround: string;
  customSystemPrompt: string;
  status: Status;
  stage?: string;
  progress?: number;
  error?: string;
  resultAttachmentId?: number;
};
