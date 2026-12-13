import { z } from "zod";

export const uploadDocumentSchema = z.object({
  kind: z.enum(["PHOTO", "DOCUMENT"], { message: "Choose what you are uploading." }),
  title: z.string().trim().min(2, "Enter a title.").max(120),
  file: z.instanceof(File, { message: "Choose a file to upload." }),
});
