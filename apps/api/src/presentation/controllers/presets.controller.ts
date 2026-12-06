import { Controller, Get } from "@nestjs/common";
import * as fs from "node:fs/promises";
import * as path from "node:path";

@Controller("presets")
export class PresetsController {
  private readonly repoRoot = path.resolve(process.cwd(), "../..");

  private async readJsonSafe(filePath: string, fallback = {}) {
    try {
      return JSON.parse(await fs.readFile(filePath, "utf-8"));
    } catch {
      return fallback;
    }
  }

  @Get()
  async list() {
    const presets: any[] = [];
    presets.push({
      id: "default",
      name: "Mặc định (Anime 9:16)",
      styleGuide: await this.readJsonSafe(
        path.join(this.repoRoot, "config", "style_guide.json")
      ),
      characters: await this.readJsonSafe(
        path.join(this.repoRoot, "config", "characters.json")
      ),
    });

    const stylesDir = path.join(this.repoRoot, "config", "styles");
    try {
      const files = await fs.readdir(stylesDir);
      for (const file of files) {
        if (!file.endsWith(".json")) continue;
        const id = path.basename(file, ".json");
        const styleGuide = await this.readJsonSafe(path.join(stylesDir, file));
        const characters = await this.readJsonSafe(
          path.join(this.repoRoot, "config", "characters", file)
        );
        presets.push({
          id,
          name: styleGuide.series_name || id,
          styleGuide,
          characters,
        });
      }
    } catch {
      // Bỏ qua nếu chưa có config/styles
    }

    return { presets };
  }
}
