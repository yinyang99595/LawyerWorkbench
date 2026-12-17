export interface ExportService {
  getExportDirectory(): string;
}

export class LocalExportService implements ExportService {
  public constructor(private readonly exportDirectory: string) {}

  public getExportDirectory(): string {
    return this.exportDirectory;
  }
}
