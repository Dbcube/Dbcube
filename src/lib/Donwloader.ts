import { BinaryType } from "../@types/Binary";
import { Arquitecture } from "./Arquitecture";
import * as fs from "fs";
import * as path from "path";
import * as os from "os";
import followRedirects from 'follow-redirects';
const { https } = followRedirects;
import * as unzipper from "unzipper";
import { IncomingMessage } from 'http';
import ora from "ora";
import chalk from "chalk";
import { fileURLToPath } from "url";
import { dirname } from "path";

interface DownloadProgress {
    downloaded: number;
    total: number;
    percentage: number;
}

interface BinaryVersion {
    date_published: string;
    name: string;
    version: string;
    platforms: string[];
    download_url: string;
}

class Downloader {
    private static mainSpinner: any = null;

    /** El CLI dibuja su propia UI: core no debe escribir en la terminal. */
    private static get quiet(): boolean {
        return process.env.DBCUBE_QUIET === '1';
    }

    /** Spinner inerte para el modo silencioso (misma interfaz, sin salida). */
    private static noopSpinner(): any {
        const noop: any = { text: '', start() { return noop; }, succeed() {}, fail() {}, stop() {}, warn() {}, info() {} };
        return noop;
    }
    private static currentSpinner: any = null;
    private static readonly VERSION_URLS = {
        query: 'https://raw.githubusercontent.com/Dbcube/binaries/main/query-engines.json',
        schema: 'https://raw.githubusercontent.com/Dbcube/binaries/main/schema-engines.json'
    };

    /**
     * Fetch latest version from GitHub
     */
    private static async fetchLatestVersion(prefix: 'query' | 'schema'): Promise<string> {
        const url = this.VERSION_URLS[prefix];

        return new Promise((resolve, reject) => {
            https.get(url, (response: IncomingMessage) => {
                let data = '';

                response.on('data', (chunk) => {
                    data += chunk;
                });

                response.on('end', () => {
                    try {
                        const versions: BinaryVersion[] = JSON.parse(data);
                        if (versions && versions.length > 0) {
                            // Get the latest version (first in array)
                            resolve(versions[0].version);
                        } else {
                            reject(new Error('No versions found'));
                        }
                    } catch (error) {
                        reject(error);
                    }
                });

                response.on('error', reject);
            }).on('error', reject);
        });
    }

    /**
     * Extract version from binary filename
     * Example: schema-engine-v1.0.0-windows-x64.exe -> v1.0.0
     */
    private static extractVersionFromFilename(filename: string): string | null {
        const match = filename.match(/-(v\d+\.\d+\.\d+)-/);
        return match ? match[1] : null;
    }

    /**
     * Get local version of installed binary
     */
    private static getLocalVersion(binDir: string, prefix: string): string | null {
        try {
            const files = fs.readdirSync(binDir);
            const binaryPattern = new RegExp(`^${prefix}-engine-v`);
            const binaryFile = files.find(f => binaryPattern.test(f));

            if (binaryFile) {
                return this.extractVersionFromFilename(binaryFile);
            }
        } catch (error) {
            // Directory doesn't exist or can't read
        }
        return null;
    }

    /**
     * Compare versions (returns true if remote is newer)
     */
    private static isNewerVersion(localVersion: string | null, remoteVersion: string): boolean {
        if (!localVersion) return true; // No local version, download

        // Remove 'v' prefix if exists
        const cleanLocal = localVersion.replace(/^v/, '');
        const cleanRemote = remoteVersion.replace(/^v/, '');

        const localParts = cleanLocal.split('.').map(Number);
        const remoteParts = cleanRemote.split('.').map(Number);

        for (let i = 0; i < 3; i++) {
            if (remoteParts[i] > localParts[i]) return true;
            if (remoteParts[i] < localParts[i]) return false;
        }

        return false; // Versions are equal
    }

    /**
     * Delete old binary files
     */
    private static deleteOldBinary(binDir: string, prefix: string): void {
        try {
            const files = fs.readdirSync(binDir);
            const binaryPattern = new RegExp(`^${prefix}-engine-`);

            files.forEach(file => {
                if (binaryPattern.test(file)) {
                    const filePath = path.join(binDir, file);
                    try {
                        fs.unlinkSync(filePath);
                        if (!Downloader.quiet) console.log(`Deleted old binary: ${file}`);
                    } catch (err) {
                        console.warn(`⚠️  Could not delete: ${file}`);
                    }
                }
            });
        } catch (error) {
            // Ignore errors
        }
    }

    static get(prefix: string): BinaryType & { name: string; url: string; version: string } {
        const arch = new Arquitecture();
        const platform = arch.getPlatform();
        const architecture = arch.getArchitecture();

        const platformMap: Record<string, string> = {
            windows: "windows",
            linux: "linux",
            darwin: "macos"
        };

        const archMap: Record<string, string> = {
            x86_64: "x64",
            aarch64: "arm64"
        };

        const plat = platformMap[platform];
        const archSuffix = archMap[architecture];

        if (plat && archSuffix) {
            // Note: This is a sync method, version will be "latest" placeholder
            // The actual version will be resolved during download
            const baseName = `${prefix}-engine-${plat}-${archSuffix}`;
            const binaryName = platform === "windows" ? `${baseName}.exe` : baseName;

            const url = `https://github.com/Dbcube/binaries/releases/download/${prefix}-engine/${prefix}-engine-latest-${plat}-${archSuffix}.zip`;
            return {
                name: binaryName,
                url,
                version: "latest",
                query_engine: binaryName,
                schema_engine: `${prefix}-engine-${plat}-${archSuffix}${platform === "windows" ? ".exe" : ""}`
            };
        }

        return {
            name: "",
            url: "",
            version: "",
            query_engine: "",
            schema_engine: ""
        };
    }

    /**
     * Get binary info with actual version from GitHub
     */
    static async getWithVersion(prefix: 'query' | 'schema'): Promise<BinaryType & { name: string; url: string; version: string }> {
        const arch = new Arquitecture();
        const platform = arch.getPlatform();
        const architecture = arch.getArchitecture();

        const platformMap: Record<string, string> = {
            windows: "windows",
            linux: "linux",
            darwin: "macos"
        };

        const archMap: Record<string, string> = {
            x86_64: "x64",
            aarch64: "arm64"
        };

        const plat = platformMap[platform];
        const archSuffix = archMap[architecture];

        if (plat && archSuffix) {
            // Fetch latest version from GitHub
            const version = await this.fetchLatestVersion(prefix);

            const baseName = `${prefix}-engine-${version}-${plat}-${archSuffix}`;
            const binaryName = platform === "windows" ? `${baseName}.exe` : baseName;

            const url = `https://github.com/Dbcube/binaries/releases/download/${prefix}-engine/${prefix}-engine-${version}-${plat}-${archSuffix}.zip`;
            return {
                name: binaryName,
                url,
                version,
                query_engine: binaryName,
                schema_engine: binaryName
            };
        }

        return {
            name: "",
            url: "",
            version: "",
            query_engine: "",
            schema_engine: ""
        };
    }

    static async download(targetDir?: string): Promise<void> {
        const binDir = targetDir || this.getDefaultBinDir();
        fs.mkdirSync(binDir, { recursive: true });

        // Spinner principal. En modo silencioso (el CLI dibuja su propia UI) usamos
        // uno inerte: dos procesos escribiendo en la misma TTY se pisan entre sí.
        this.mainSpinner = Downloader.quiet
            ? Downloader.noopSpinner()
            : ora({
                text: chalk.blue('Checking engine versions...'),
                spinner: 'dots12'
            }).start();

        const binariesToProcess: Array<{ prefix: 'query' | 'schema'; needsUpdate: boolean; localVersion: string | null; remoteVersion: string }> = [];

        // Check versions for all engines (sqlite-engine retirado: el config.db
        // interno ahora lo lee el query-engine)
        for (const prefix of ['query', 'schema'] as const) {
            try {
                const localVersion = this.getLocalVersion(binDir, prefix);
                const remoteVersion = await this.fetchLatestVersion(prefix);
                const needsUpdate = this.isNewerVersion(localVersion, remoteVersion);

                binariesToProcess.push({
                    prefix,
                    needsUpdate,
                    localVersion,
                    remoteVersion
                });

                if (!Downloader.quiet) {
                    if (needsUpdate) {
                        console.log(`\n${prefix}-engine: ${localVersion || 'not installed'} -> ${remoteVersion}`);
                    } else if (localVersion) {
                        console.log(`\n${prefix}-engine: ${localVersion} (up to date)`);
                    }
                }
            } catch (error) {
                console.warn(`⚠️  Could not check version for ${prefix}-engine, will attempt download`);
                binariesToProcess.push({
                    prefix,
                    needsUpdate: true,
                    localVersion: null,
                    remoteVersion: 'latest'
                });
            }
        }

        const binariesToDownload = binariesToProcess.filter(b => b.needsUpdate);

        if (binariesToDownload.length === 0) {
            this.mainSpinner.succeed(chalk.green('All binaries are up to date'));
            return;
        }

        // Show update progress
        this.mainSpinner.text = chalk.blue(`Updating ${binariesToDownload.length} binary(ies)...`);

        try {
            // Download and update binaries in parallel. allSettled: si una
            // descarga falla las demás terminan igual y se reportan TODOS los
            // errores (Promise.all descartaba los resultados restantes).
            const results = await Promise.allSettled(binariesToDownload.map(async (binary) => {
                const maxRetries = 3;
                let attempt = 0;

                while (attempt <= maxRetries) {
                    try {
                        // Get binary info with version
                        const binaryInfo = await this.getWithVersion(binary.prefix);

                        if (!binaryInfo.name || !binaryInfo.url) {
                            throw new Error(`Platform or architecture not supported for ${binary.prefix}`);
                        }

                        const tempZipPath = path.join(os.tmpdir(), `dbcube-${binary.prefix}-${Date.now()}.zip`);
                        const finalBinaryPath = path.join(binDir, binaryInfo.name);

                        // Delete old binary first
                        this.deleteOldBinary(binDir, binary.prefix);

                        // Download
                        await this.downloadFileWithProgress(binaryInfo.url, tempZipPath, binary.prefix);

                        // Extract
                        await this.extractBinary(tempZipPath, finalBinaryPath, binary.prefix);

                        if (!Downloader.quiet) console.log(`${binary.prefix}-engine updated to ${binary.remoteVersion}`);
                        break;

                    } catch (error: unknown) {
                        const errorMessage = error instanceof Error ? error.message : 'Unknown error';

                        if (attempt < maxRetries && (
                            errorMessage.includes('ECONNRESET') ||
                            errorMessage.includes('timeout') ||
                            errorMessage.includes('ETIMEDOUT') ||
                            errorMessage.includes('ENOTFOUND')
                        )) {
                            attempt++;
                            if (!Downloader.quiet) console.log(`Retrying ${binary.prefix}-engine (${attempt}/${maxRetries})...`);
                            await new Promise(resolve => setTimeout(resolve, 1000 + Math.random() * 1000));
                        } else {
                            throw new Error(`Error downloading ${binary.prefix}: ${errorMessage}`);
                        }
                    }
                }
            }));

            const failures = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
            if (failures.length > 0) {
                const messages = failures.map(f => f.reason instanceof Error ? f.reason.message : String(f.reason));
                throw new Error(messages.join(' | '));
            }

            // Complete successfully
            this.mainSpinner.succeed(chalk.green('Binaries updated successfully'));
        } catch (error: unknown) {
            const errorMessage = error instanceof Error ? error.message : 'Unknown error';
            this.mainSpinner.fail(chalk.red(`Error updating binaries: ${errorMessage}`));
            throw error;
        }
    }

    private static updateMainProgress(binary: string, current: number, total: number, status: string, attempt?: number) {
        const progressBar = this.createProgressBar(current, total);
        const statusEmojis = {
            downloading: '📥',
            extracting: '📦',
            completed: '✅',
            exists: '✅',
            retrying: '🔄'
        };

        const statusMessages = {
            downloading: chalk.blue('descargando'),
            extracting: chalk.yellow('extrayendo'),
            completed: chalk.green('completado'),
            exists: chalk.gray('existe'),
            retrying: chalk.yellow(`reintentando (${attempt}/${3})`)
        };

        const emoji = statusEmojis[status as keyof typeof statusEmojis] || '📥';
        const message = statusMessages[status as keyof typeof statusMessages] || status;

        this.mainSpinner.text = `${progressBar} ${emoji} ${chalk.bold(binary)} - ${message}`;
    }

    private static createProgressBar(current: number, total: number, width: number = 20): string {
        const filled = Math.round((current / total) * width);
        const empty = width - filled;
        const filledBar = chalk.green('█'.repeat(filled));
        const emptyBar = chalk.gray('░'.repeat(empty));
        const percentage = chalk.bold(`${current}/${total}`);
        return `[${filledBar}${emptyBar}] ${percentage}`;
    }

    private static downloadFileWithProgress(url: string, outputPath: string, prefix: string): Promise<void> {
        return new Promise((resolve, reject) => {
            const request = https.get(url, { timeout: 0 }, (response: IncomingMessage) => {
                if (response.statusCode === 302 || response.statusCode === 301) {
                    const redirectUrl = response.headers.location;
                    if (redirectUrl) {
                        return this.downloadFileWithProgress(redirectUrl, outputPath, prefix).then(resolve).catch(reject);
                    }
                }

                if (response.statusCode !== 200) {
                    reject(new Error(`HTTP ${response.statusCode} para ${prefix}`));
                    return;
                }

                const file = fs.createWriteStream(outputPath);
                const totalBytes = parseInt(response.headers['content-length'] || '0', 10);
                let downloadedBytes = 0;

                response.on('data', (chunk) => {
                    downloadedBytes += chunk.length;
                    file.write(chunk);

                    if (totalBytes > 0) {
                        const progress: DownloadProgress = {
                            downloaded: downloadedBytes,
                            total: totalBytes,
                            percentage: (downloadedBytes / totalBytes) * 100
                        };
                        this.updateDownloadProgress(prefix, progress);
                    }
                });

                response.on('end', () => {
                    // Resolver recién cuando el archivo está flushed a disco;
                    // si no, extractBinary puede leer un ZIP incompleto
                    file.end(() => resolve());
                });

                response.on('error', (err) => {
                    file.close();
                    this.cleanupFile(outputPath);
                    reject(err);
                });

                file.on('error', (err) => {
                    file.close();
                    this.cleanupFile(outputPath);
                    reject(err);
                });
            });

            request.on('error', reject);
            request.on('timeout', () => {
                request.destroy();
                reject(new Error(`Timeout descargando ${prefix}`));
            });
        });
    }

    private static updateDownloadProgress(binary: string, progress: DownloadProgress) {
        const percentage = progress.percentage.toFixed(1);
        const downloaded = (progress.downloaded / 1024 / 1024).toFixed(1);
        const total = (progress.total / 1024 / 1024).toFixed(1);

        // Create a mini progress bar for the binary
        const barWidth = 15;
        const filled = Math.round((progress.percentage / 100) * barWidth);
        const empty = barWidth - filled;
        const progressBar = chalk.green('█'.repeat(filled)) + chalk.gray('░'.repeat(empty));

        const progressText = `[${progressBar}] ${percentage}% (${downloaded}/${total}MB)`;
        this.mainSpinner.text = `📥 ${chalk.bold(binary)} - ${progressText}`;
    }

    // Identifica si una entrada del ZIP es una LIBRERÍA embebida (no el ejecutable):
    //   *-embedded-*.{so,dll,dylib}  ·  *-node-*.node  ·  cualquier .so/.dll/.dylib/.node
    // El EJECUTABLE es el único que NO matchea esto (sin extensión en linux/mac,
    // .exe en windows).
    private static isEmbeddedLib(basename: string): boolean {
        return /-(embedded|node)-/.test(basename) || /\.(so|dll|dylib|node)$/i.test(basename);
    }

    private static extractBinary(zipPath: string, outputPath: string, prefix: string): Promise<void> {
        return new Promise((resolve, reject) => {
            // Los ZIPs traen el EJECUTABLE y, desde v1.1.0, las libs embebidas
            // (query-engine-embedded-*.{so,dll,dylib} y query-engine-node-*.node).
            //
            // IMPORTANTE: el ejecutable se elige POR NOMBRE, no por posición. Antes
            // se tomaba la primera entrada del zip, pero el orden no está garantizado
            // (Compress-Archive ordena alfabético) → en Linux la `.so` quedaba primera
            // y se ejecutaba como binario → SIGSEGV. Ahora el ejecutable es la única
            // entrada que NO es una lib embebida; el resto conserva su nombre.
            const outDir = path.dirname(outputPath);
            let extracted = 0;
            let mainExtracted = false;
            const pending: Promise<void>[] = [];

            fs.createReadStream(zipPath)
                .pipe(unzipper.Parse())
                .on('entry', (entry: unzipper.Entry) => {
                    if (entry.type !== 'File') {
                        entry.autodrain();
                        return;
                    }
                    const base = path.basename(entry.path);
                    // El ejecutable = la (única) entrada que no es lib embebida.
                    const isMain = !mainExtracted && !this.isEmbeddedLib(base);
                    if (isMain) mainExtracted = true;
                    extracted++;
                    const target = isMain ? outputPath : path.join(outDir, base);

                    pending.push(new Promise<void>((res, rej) => {
                        const writeStream = fs.createWriteStream(target);
                        entry.pipe(writeStream);
                        writeStream.on('finish', () => {
                            if (process.platform !== 'win32') {
                                try { fs.chmodSync(target, 0o755); } catch { /* fs sin permisos */ }
                            }
                            res();
                        });
                        writeStream.on('error', rej);
                    }));
                })
                .on('error', (err: Error) => {
                    this.cleanupFile(zipPath);
                    reject(err);
                })
                .on('close', () => {
                    Promise.all(pending)
                        .then(() => {
                            this.cleanupFile(zipPath);
                            if (extracted === 0) {
                                reject(new Error(`No se encontró archivo válido en el ZIP para ${prefix}`));
                            } else if (!mainExtracted) {
                                // Solo había libs y ningún ejecutable → ZIP corrupto/mal
                                // armado. Fallar fuerte en vez de spawnear una .so (SIGSEGV).
                                reject(new Error(`El ZIP de ${prefix} no contiene un ejecutable (solo libs embebidas). ZIP mal empaquetado.`));
                            } else {
                                resolve();
                            }
                        })
                        .catch((err) => {
                            this.cleanupFile(zipPath);
                            reject(err);
                        });
                });
        });
    }

    private static cleanupFile(filePath: string): void {
        try {
            if (fs.existsSync(filePath)) {
                fs.unlinkSync(filePath);
            }
        } catch {
            // Ignore cleanup errors
        }
    }

    private static getDefaultBinDir(): string {
        // Get __dirname equivalent for ESM
        const __filename = typeof import.meta !== 'undefined' && import.meta.url
            ? fileURLToPath(import.meta.url)
            : '';
        const __dirname = __filename ? dirname(__filename) : process.cwd();

        // Try to find a suitable directory for binaries in order of preference
        const possibleDirs = [
            path.resolve(process.cwd(), '.dbcube', 'bin'),
            path.resolve(process.cwd(), 'node_modules', '.dbcube', 'bin'),
            path.resolve(__dirname, '..', 'bin'),
        ];

        // Use the first one that can be created or already exists
        for (const dir of possibleDirs) {
            try {
                if (!fs.existsSync(dir)) {
                    fs.mkdirSync(dir, { recursive: true });
                }
                // Test write permissions
                const testFile = path.join(dir, '.test');
                fs.writeFileSync(testFile, 'test');
                fs.unlinkSync(testFile);
                return dir;
            } catch {
                // Try next directory
                continue;
            }
        }

        // Fallback to .dbcube directory in temp
        const tempDir = path.join(os.tmpdir(), '.dbcube', 'bin');
        fs.mkdirSync(tempDir, { recursive: true });
        return tempDir;
    }
}

export { Downloader };