import { BadRequestException, Body, Controller, Get, Post } from "@nestjs/common";
import { sanitizeApiKeys, sanitizeCharacters, sanitizeStyleGuide } from "../../common/sanitize-input";
import { ManageScriptsUseCase } from "../../application/use-cases/manage-scripts.use-case";
import { EvaluateScriptUseCase } from "../../application/use-cases/evaluate-script.use-case";
import { AdaptScriptUseCase } from "../../application/use-cases/adapt-script.use-case";

@Controller("scripts")
export class ScriptsController {
  constructor(
    private readonly manageScripts: ManageScriptsUseCase,
    private readonly evaluateScript: EvaluateScriptUseCase,
    private readonly adaptScript: AdaptScriptUseCase
  ) {}

  @Get()
  async list() {
    const scripts = await this.manageScripts.list();
    return { scripts };
  }

  @Post()
  async save(@Body() body: any) {
    if (typeof body?.content !== "string" || !body.content.trim()) {
      throw new BadRequestException("Nội dung kịch bản không được rỗng.");
    }
    if (body.content.length > 300_000) {
      throw new BadRequestException("Kịch bản quá dài (tối đa 300.000 ký tự).");
    }
    return this.manageScripts.saveVersion({
      id: body.id,
      seriesName: body.seriesName,
      title: body.title,
      content: body.content,
      score: body.score,
    });
  }

  @Post("evaluate")
  async evaluate(@Body() body: any) {
    const evaluation = await this.evaluateScript.execute({
      scriptContent: typeof body?.scriptContent === "string" ? body.scriptContent : "",
      styleGuide: sanitizeStyleGuide(body?.styleGuide),
      characters: sanitizeCharacters(body?.characters),
      geminiApiKey: sanitizeApiKeys(body?.apiKeys).geminiApiKey,
    });
    return { evaluation };
  }

  @Post("adapt")
  async adapt(@Body() body: any) {
    if (typeof body?.scriptContent !== "string" || !body.scriptContent.trim()) {
      throw new BadRequestException("Thiếu nội dung kịch bản.");
    }
    if (body.scriptContent.length > 300_000) {
      throw new BadRequestException("Kịch bản quá dài (tối đa 300.000 ký tự).");
    }
    const adaptedContent = await this.adaptScript.execute({
      scriptContent: body.scriptContent,
      characters: sanitizeCharacters(body.characters),
      apiKeys: sanitizeApiKeys(body.apiKeys),
    });
    return { adaptedContent };
  }
}
