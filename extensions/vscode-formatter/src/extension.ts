import * as vscode from 'vscode';
import { CubeCompletionProvider } from './completionProvider';
import { CubeHoverProvider } from './hoverProvider';
import { CubeDocumentSemanticTokensProvider } from './semanticTokensProvider';
import { CubeDiagnosticsProvider } from './diagnosticsProvider';
import { CubeFormattingProvider } from './formattingProvider';

/**
 * Activates the Cube Language Support extension.
 * Registers all language providers and commands for .cube files.
 * @param context - The extension context for managing subscriptions and lifecycle
 */
export function activate(context: vscode.ExtensionContext) {
    const cubeLanguageId = 'cube';

    // Register completion provider
    const completionProvider = vscode.languages.registerCompletionItemProvider(
        cubeLanguageId,
        new CubeCompletionProvider(),
        '@', '(', '{', '"', ':', ';'
    );

    // Register hover provider
    const hoverProvider = vscode.languages.registerHoverProvider(
        cubeLanguageId,
        new CubeHoverProvider()
    );

    // Register semantic tokens provider
    const semanticTokensProvider = vscode.languages.registerDocumentSemanticTokensProvider(
        cubeLanguageId,
        new CubeDocumentSemanticTokensProvider(),
        CubeDocumentSemanticTokensProvider.legend
    );

    // Register diagnostics provider
    const diagnosticsProvider = new CubeDiagnosticsProvider();
    const diagnosticsDisposable = diagnosticsProvider.activate(context);

    // Register formatting provider
    const formattingProvider = vscode.languages.registerDocumentFormattingEditProvider(
        cubeLanguageId,
        new CubeFormattingProvider()
    );

    // Register commands
    const validateCommand = vscode.commands.registerCommand('cube.validateFile', () => {
        const activeEditor = vscode.window.activeTextEditor;
        if (activeEditor && activeEditor.document.languageId === cubeLanguageId) {
            diagnosticsProvider.validateDocument(activeEditor.document);
            vscode.window.showInformationMessage('Cube file validated successfully!');
        } else {
            vscode.window.showWarningMessage('Please open a .cube file to validate.');
        }
    });

    const formatCommand = vscode.commands.registerCommand('cube.formatDocument', () => {
        const activeEditor = vscode.window.activeTextEditor;
        if (activeEditor && activeEditor.document.languageId === cubeLanguageId) {
            vscode.commands.executeCommand('editor.action.formatDocument');
        } else {
            vscode.window.showWarningMessage('Please open a .cube file to format.');
        }
    });

    // Add all disposables to context
    context.subscriptions.push(
        completionProvider,
        hoverProvider,
        semanticTokensProvider,
        diagnosticsDisposable,
        formattingProvider,
        validateCommand,
        formatCommand
    );

    console.log('Cube Language Support extension activated');
}

/**
 * Deactivates the Cube Language Support extension.
 * Called when the extension is being deactivated.
 */
export function deactivate() {
    console.log('Cube Language Support extension deactivated');
}