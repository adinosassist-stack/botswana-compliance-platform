/** Bounded document validation shared with AI authoring. */
import {validateAiDocumentModel} from "../shared/ai-document-model.js";
export function validateExportDocument(model){
 return validateAiDocumentModel({
  documentType:model?.documentType||"report",
  title:model?.title,recipient:model?.recipient||"",date:model?.date||"",
  subject:model?.subject||"",language:model?.language||"en",
  blocks:model?.blocks,references:model?.references??[]
 });
}
