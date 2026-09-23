export type ExtractedPage = {
  title: string;
  author: string;
  description: string;
  site: string;
  published: string;
  image: string;
  url: string;
  markdown: string;
  wordCount: number;
  usedSelection: boolean;
};

export type ClippingEnvelope = {
  protocol: "aishow-clipper-v1";
  nonce: string;
  title: string;
  sourceUrl: string;
  markdown: string;
  capturedAt: string;
};
