#!/usr/bin/env node
const ui = require('../../utils/ui');
const theme = require('../../ui/theme');
const renderer = require('../../ui/renderer');
const { t } = require('../../i18n');
const { select } = require('@inquirer/prompts');
const path = require('path');
const fs = require('fs');
const https = require('https');
const os = require('os');
const unzipper = require('unzipper');

// Parse arguments: dbcube run download:query-engine v3.1.1
// or: dbcube run download (interactive mode)
const args = process.argv.slice(2);

const SUPPORTED_BINARIES = {
    'query-engine': 'query',
    'schema-engine': 'schema'
};

const PLATFORM_MAP = {
    win32: 'windows',
    linux: 'linux',
    darwin: 'macos'
};

const ARCH_MAP = {
    x64: 'x64',
    arm64: 'arm64'
};

function getPlatformInfo() {
    const platform = PLATFORM_MAP[process.platform];
    const arch = ARCH_MAP[process.arch];

    if (!platform || !arch) {
        throw new Error(`Plataforma no soportada: ${process.platform} ${process.arch}`);
    }

    return { platform, arch };
}

function getBinDir() {
    const possibleDirs = [
        path.resolve(process.cwd(), '.dbcube', 'bin'),
        path.resolve(process.cwd(), 'node_modules', '.dbcube', 'bin'),
    ];

    for (const dir of possibleDirs) {
        try {
            if (!fs.existsSync(dir)) {
                fs.mkdirSync(dir, { recursive: true });
            }
            return dir;
        } catch {
            continue;
        }
    }

    const tempDir = path.join(os.tmpdir(), '.dbcube', 'bin');
    fs.mkdirSync(tempDir, { recursive: true });
    return tempDir;
}

async function downloadBinary(engineType, version) {
    const label = `${engineType} ${version}`;
    renderer.taskStart(label);

    try {
        const { platform, arch } = getPlatformInfo();
        const prefix = SUPPORTED_BINARIES[engineType];

        if (!prefix) {
            throw new Error(`Unsupported engine: ${engineType}`);
        }

        const baseName = `${prefix}-engine-${platform}-${arch}`;
        const binaryName = platform === 'windows' ? `${baseName}.exe` : baseName;

        const versionTag = version === 'latest' ? version : `v${version}`;
        const url = `https://github.com/Dbcube/binaries/releases/download/${prefix}-engine/${prefix}-engine-${versionTag}-${platform}-${arch}.zip`;

        const binDir = getBinDir();
        const finalBinaryPath = path.join(binDir, binaryName);

        // Quitar la versión previa del mismo engine, si existe.
        if (fs.existsSync(finalBinaryPath)) {
            try {
                fs.unlinkSync(finalBinaryPath);
            } catch {
                // Si no se puede borrar, la extracción lo sobrescribe.
            }
        }

        const tempZipPath = path.join(os.tmpdir(), `dbcube-${prefix}-${Date.now()}.zip`);

        await downloadFile(url, tempZipPath, (progress) => {
            renderer.taskProgress(`${progress.percentage.toFixed(0)}%`);
        });

        renderer.taskProgress(t('update.extracting'));
        await extractBinary(tempZipPath, finalBinaryPath);
        cleanupFile(tempZipPath);

        renderer.taskDone(label);

    } catch (error) {
        renderer.taskFail(label);
        renderer.line(`  ${theme.dim(error.message)}`);
        process.exit(1);
    }
}

function downloadFile(url, outputPath, onProgress) {
    return new Promise((resolve, reject) => {
        https.get(url, { timeout: 30000 }, (response) => {
            // Handle redirects
            if (response.statusCode === 302 || response.statusCode === 301) {
                const redirectUrl = response.headers.location;
                if (redirectUrl) {
                    return downloadFile(redirectUrl, outputPath, onProgress).then(resolve).catch(reject);
                }
            }

            if (response.statusCode !== 200) {
                reject(new Error(`HTTP ${response.statusCode}: El binario no existe para esta versión`));
                return;
            }

            const file = fs.createWriteStream(outputPath);
            const totalBytes = parseInt(response.headers['content-length'] || '0', 10);
            let downloadedBytes = 0;

            response.on('data', (chunk) => {
                downloadedBytes += chunk.length;
                file.write(chunk);

                if (totalBytes > 0 && onProgress) {
                    onProgress({
                        downloaded: downloadedBytes,
                        total: totalBytes,
                        percentage: (downloadedBytes / totalBytes) * 100
                    });
                }
            });

            response.on('end', () => {
                file.end();
                resolve();
            });

            response.on('error', (err) => {
                file.close();
                cleanupFile(outputPath);
                reject(err);
            });

            file.on('error', (err) => {
                file.close();
                cleanupFile(outputPath);
                reject(err);
            });
        }).on('error', reject).on('timeout', () => {
            reject(new Error('Timeout descargando el archivo'));
        });
    });
}

function extractBinary(zipPath, outputPath) {
    return new Promise((resolve, reject) => {
        let extracted = false;

        fs.createReadStream(zipPath)
            .pipe(unzipper.Parse())
            .on('entry', (entry) => {
                if (entry.type === 'File' && !extracted) {
                    extracted = true;
                    const writeStream = fs.createWriteStream(outputPath);

                    entry.pipe(writeStream);

                    writeStream.on('finish', () => {
                        if (process.platform !== 'win32') {
                            fs.chmodSync(outputPath, 0o755);
                        }
                        resolve();
                    });

                    writeStream.on('error', (err) => {
                        reject(err);
                    });
                } else {
                    entry.autodrain();
                }
            })
            .on('error', (err) => {
                reject(err);
            })
            .on('close', () => {
                if (!extracted) {
                    reject(new Error('No se encontró archivo válido en el ZIP'));
                }
            });
    });
}

function cleanupFile(filePath) {
    try {
        if (fs.existsSync(filePath)) {
            fs.unlinkSync(filePath);
        }
    } catch {
        // Ignore cleanup errors
    }
}

function unsupported(engineType) {
    ui.error(t('download.unsupported', { engine: engineType }), [
        t('download.availableEngines', { list: Object.keys(SUPPORTED_BINARIES).join(', ') }),
    ]);
    process.exit(1);
}

async function interactiveMode() {
    renderer.section(t('download.title'));

    const engineType = await select({
        message: t('download.selectEngine'),
        choices: [
            { name: 'query-engine', value: 'query-engine' },
            { name: 'schema-engine', value: 'schema-engine' },
        ],
    });

    const version = await select({
        message: t('download.selectVersion'),
        choices: [{ name: t('download.latest'), value: 'latest' }],
    });

    await downloadBinary(engineType, version);
}

async function main() {
    if (args.length === 0) {
        await interactiveMode();
    } else if (args.length === 1) {
        const engineType = args[0];
        if (!SUPPORTED_BINARIES[engineType]) unsupported(engineType);
        renderer.section(t('download.title'));
        await downloadBinary(engineType, 'latest');
    } else if (args.length === 2) {
        const engineType = args[0];
        let version = args[1];

        // Quitar el prefijo 'v' si viene.
        if (version.startsWith('v')) {
            version = version.substring(1);
        }

        if (!SUPPORTED_BINARIES[engineType]) unsupported(engineType);

        renderer.section(t('download.title'));
        await downloadBinary(engineType, version);
    } else {
        ui.error(t('download.tooManyArgs'));
        renderer.line(theme.dim(t('download.usage')));
        for (const usage of [
            'dbcube run download',
            'dbcube run download schema-engine',
            'dbcube run download schema-engine v1.1.2',
        ]) {
            renderer.line(`  ${theme.name(usage)}`);
        }
        renderer.blank();
        process.exit(1);
    }
}

main().catch(ui.handleError);
