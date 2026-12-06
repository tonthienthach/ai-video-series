import { BadRequestException, Body, Controller, Get, Post } from "@nestjs/common";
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
    if (!body?.content?.trim()) {
      throw new BadRequestException("Nội dung kịch bản không được rỗng.");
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
      scriptContent: body?.scriptContent,
      styleGuide: body?.styleGuide,
      characters: body?.characters,
      geminiApiKey: body?.apiKeys?.geminiApiKey,
    });
    return { evaluation };
  }

  @Post("adapt")
  async adapt(@Body() body: any) {
    if (!body?.scriptContent?.trim()) {
      throw new BadRequestException("Thiếu nội dung kịch bản.");
    }
    const adaptedContent = await this.adaptScript.execute({
      seriesName: body.seriesName || "custom-series",
      episodeName: body.episodeName || "tap_01",
      scriptContent: body.scriptContent,
      characters: body.characters,
      apiKeys: body.apiKeys,
    });
    return { adaptedContent };
  }
}
