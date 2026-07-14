#!/usr/bin/env node
const ui = require('../utils/ui');
const theme = require('../ui/theme');
const renderer = require('../ui/renderer');
const { t } = require('../i18n');
const path = require('path');
const fs = require('fs');
const https = require('https');
const os = require('os');
const unzipper = require('unzipper');

const VERSION_URLS = {
    'query-engine': 'https://raw.githubusercontent.com/Dbcube/binaries/main/query-engines.json',
    'schema-engine': 'https://raw.githubusercontent.com/Dbcube/binaries/main/schema-engines.json'
};

const BINARY_PREFIX_MAP = {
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

/**
 * Fetch latest version from GitHub
 */
function fetchLatestVersion(engineType) {
    const url = VERSION_URLS[engineType];

    return new Promise((resolve, reject) => {
        https.get(url, (response) => {
            let data = '';

            response.on('data', (chunk) => {
                data += chunk;
            });

            response.on('end', () => {
                try {
                    const versions = JSON.parse(data);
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
function extractVersionFromFilename(filename) {
    const match = filename.match(/-(v\d+\.\d+\.\d+)-/);
    return match ? match[1] : null;
}

/**
 * Get local version of installed binary
 */
function getLocalVersion(binDir, prefix) {
    try {
        const files = fs.readdirSync(binDir);
        const binaryPattern = new RegExp(`^${prefix}-engine-v`);
        const binaryFile = files.find(f => binaryPattern.test(f));

        if (binaryFile) {
            return extractVersionFromFilename(binaryFile);
        }
    } catch (error) {
        // Directory doesn't exist or can't read
    }
    return null;
}

/**
 * Compare versions (returns true if remote is newer)
 */
function isNewerVersion(localVersion, remoteVersion) {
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
function deleteOldBinary(binDir, prefix) {
    try {
        const files = fs.readdirSync(binDir);
        const binaryPattern = new RegExp(`^${prefix}-engine-`);

        files.forEach(file => {
            if (binaryPattern.test(file)) {
                const filePath = path.join(binDir, file);
                try {
                    fs.unlinkSync(filePath);
                } catch {
                    // Si no se puede borrar, la descarga lo sobrescribe igual.
                }
            }
        });
    } catch (error) {
        // Ignore errors
    }
}

/**
 * Actualiza un engine. El progreso se dibuja en la ÚNICA línea viva del
 * renderer (nada de spinners paralelos que se pisen entre sí).
 */
async function updateBinary(engineType, localVersion, remoteVersion) {
    renderer.taskStart(`${engineType} ${remoteVersion}`);

    try {
        const { platform, arch } = getPlatformInfo();
        const prefix = BINARY_PREFIX_MAP[engineType];

        if (!prefix) {
            throw new Error(`Unsupported engine: ${engineType}`);
        }

        const baseName = `${prefix}-engine-${remoteVersion}-${platform}-${arch}`;
        const binaryName = platform === 'windows' ? `${baseName}.exe` : baseName;

        const url = `https://github.com/Dbcube/binaries/releases/download/${prefix}-engine/${prefix}-engine-${remoteVersion}-${platform}-${arch}.zip`;

        const binDir = getBinDir();
        const finalBinaryPath = path.join(binDir, binaryName);

        deleteOldBinary(binDir, prefix);

        const tempZipPath = path.join(os.tmpdir(), `dbcube-${prefix}-${Date.now()}.zip`);

        await downloadFile(url, tempZipPath, (progress) => {
            renderer.taskProgress(`${progress.percentage.toFixed(0)}%`);
        });

        renderer.taskProgress(t('update.extracting'));
        await extractBinary(tempZipPath, finalBinaryPath);
        cleanupFile(tempZipPath);

        renderer.taskDone(`${engineType} ${remoteVersion}`);
        return true;

    } catch (error) {
        renderer.taskFail(`${engineType} ${remoteVersion}`);
        renderer.line(`  ${theme.dim(error.message)}`);
        return false;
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
                reject(new Error(`HTTP ${response.statusCode}: Binary not found for this version`));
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
            reject(new Error('Download timeout'));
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
                    reject(new Error('No valid file found in ZIP'));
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

async function main() {
    const binDir = getBinDir();
    const binaries = ['query-engine', 'schema-engine'];

    renderer.section(t('update.title'));

    const updates = [];

    for (const engineType of binaries) {
        renderer.taskStart(engineType);
        try {
            const prefix = BINARY_PREFIX_MAP[engineType];
            const localVersion = getLocalVersion(binDir, prefix);
            const remoteVersion = await fetchLatestVersion(engineType);
            const needsUpdate = isNewerVersion(localVersion, remoteVersion);

            updates.push({ engineType, localVersion, remoteVersion, needsUpdate });

            renderer.release();
            const label = needsUpdate
                ? t('update.available', {
                      engine: engineType,
                      local: localVersion || t('update.notInstalled'),
                      remote: remoteVersion,
                  })
                : t('update.current', { engine: engineType, version: localVersion });
            renderer.line(needsUpdate ? theme.name(label) : theme.dim(label));
        } catch (error) {
            renderer.release();
            renderer.line(theme.warn(t('update.checkFailed', { engine: engineType, message: error.message })));
        }
    }

    const pending = updates.filter((u) => u.needsUpdate);

    if (pending.length === 0) {
        renderer.blank();
        renderer.line(theme.ok(t('update.upToDate')));
        renderer.blank();
        return;
    }

    renderer.section(t('update.updating'));

    let successCount = 0;
    let failCount = 0;

    for (const update of pending) {
        const ok = await updateBinary(update.engineType, update.localVersion, update.remoteVersion);
        if (ok) successCount++;
        else failCount++;
    }

    renderer.blank();
    if (failCount === 0) {
        renderer.line(theme.ok(t('update.done', { count: successCount })));
        renderer.blank();
    } else if (successCount > 0) {
        renderer.line(theme.warn(t('update.partial', { ok: successCount, total: pending.length })));
        renderer.blank();
        process.exit(1);
    } else {
        renderer.line(theme.fail(t('update.none')));
        renderer.blank();
        process.exit(1);
    }
}

main().catch(ui.handleError);
