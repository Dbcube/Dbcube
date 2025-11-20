#!/usr/bin/env node
const chalk = require('chalk');
const path = require('path');
const fs = require('fs');
const https = require('https');
const os = require('os');
const unzipper = require('unzipper');
const ora = require('ora');

const BINARIES = ['query-engine', 'schema-engine', 'sqlite-engine'];

const BINARY_PREFIX_MAP = {
    'query-engine': 'query',
    'schema-engine': 'schema',
    'sqlite-engine': 'sqlite'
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

function cleanBinDirectory(binDir) {
    if (!fs.existsSync(binDir)) {
        return 0;
    }

    const files = fs.readdirSync(binDir);
    let deletedCount = 0;

    for (const file of files) {
        const filePath = path.join(binDir, file);
        try {
            const stat = fs.statSync(filePath);
            if (stat.isFile()) {
                fs.unlinkSync(filePath);
                deletedCount++;
            }
        } catch (err) {
            console.warn(chalk.yellow(`⚠️  No se pudo eliminar: ${file}`));
        }
    }

    return deletedCount;
}

async function downloadBinary(engineType, version, spinner) {
    const { platform, arch } = getPlatformInfo();
    const prefix = BINARY_PREFIX_MAP[engineType];

    if (!prefix) {
        throw new Error(`Tipo de binario no soportado: ${engineType}`);
    }

    const baseName = `${prefix}-engine-${platform}-${arch}`;
    const binaryName = platform === 'windows' ? `${baseName}.exe` : baseName;

    // Build download URL
    const versionTag = version === 'latest' ? version : `v${version}`;
    const url = `https://github.com/Dbcube/binaries/releases/download/${prefix}-engine/${prefix}-engine-${versionTag}-${platform}-${arch}.zip`;

    const binDir = getBinDir();
    const tempZipPath = path.join(os.tmpdir(), `dbcube-${prefix}-${Date.now()}.zip`);
    const finalBinaryPath = path.join(binDir, binaryName);

    spinner.text = `📥 Descargando ${chalk.cyan(engineType)}...`;

    // Download
    await downloadFile(url, tempZipPath, (progress) => {
        const percentage = progress.percentage.toFixed(1);
        spinner.text = `📥 ${chalk.cyan(engineType)}: ${percentage}%`;
    });

    spinner.text = `📦 Extrayendo ${chalk.cyan(engineType)}...`;

    // Extract
    await extractBinary(tempZipPath, finalBinaryPath);

    // Cleanup
    cleanupFile(tempZipPath);

    return finalBinaryPath;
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
                reject(new Error(`HTTP ${response.statusCode}: El binario no existe`));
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

async function main() {
    console.log(chalk.blue('\n🔄 Dbcube Upgrade - Actualización de Binarios\n'));

    const spinner = ora('Iniciando proceso de actualización...').start();

    try {
        const binDir = getBinDir();

        // Step 1: Clean bin directory
        spinner.text = '🗑️  Limpiando directorio de binarios...';
        const deletedCount = cleanBinDirectory(binDir);

        if (deletedCount > 0) {
            spinner.succeed(chalk.green(`✓ ${deletedCount} archivo(s) eliminado(s)`));
        } else {
            spinner.info(chalk.gray('No había binarios previos'));
        }

        // Step 2: Download all binaries
        console.log(chalk.cyan('\n📦 Descargando binarios latest...\n'));

        const results = [];
        let successCount = 0;
        let failCount = 0;

        for (const binary of BINARIES) {
            const binarySpinner = ora(`Procesando ${chalk.cyan(binary)}...`).start();

            try {
                const binaryPath = await downloadBinary(binary, 'latest', binarySpinner);
                binarySpinner.succeed(chalk.green(`✓ ${binary} descargado`));
                results.push({ binary, success: true, path: binaryPath });
                successCount++;
            } catch (error) {
                binarySpinner.fail(chalk.red(`✗ ${binary} falló: ${error.message}`));
                results.push({ binary, success: false, error: error.message });
                failCount++;
            }
        }

        // Summary
        console.log(chalk.cyan('\n📊 Resumen de actualización:\n'));

        for (const result of results) {
            if (result.success) {
                console.log(chalk.green(`  ✓ ${result.binary}`));
                console.log(chalk.gray(`    ${result.path}`));
            } else {
                console.log(chalk.red(`  ✗ ${result.binary}`));
                console.log(chalk.gray(`    Error: ${result.error}`));
            }
        }

        console.log('');

        if (failCount === 0) {
            console.log(chalk.green.bold(`✅ Todos los binarios (${successCount}/${BINARIES.length}) actualizados exitosamente\n`));
        } else if (successCount > 0) {
            console.log(chalk.yellow.bold(`⚠️  Actualización parcial: ${successCount}/${BINARIES.length} binarios descargados\n`));
            process.exit(1);
        } else {
            console.log(chalk.red.bold(`❌ No se pudo descargar ningún binario\n`));
            process.exit(1);
        }

    } catch (error) {
        spinner.fail(chalk.red('Error en el proceso de actualización'));
        console.error(chalk.red(`\n❌ ${error.message}\n`));
        process.exit(1);
    }
}

main().catch(err => {
    console.error(chalk.red('\n❌ Error inesperado:'), err.message);
    process.exit(1);
});
