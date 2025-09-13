import * as vscode from 'vscode';
import { DbcubeCompletionProvider } from './completionProvider';
import { DbcubeHoverProvider } from './hoverProvider';
import { DbcubeSignatureProvider } from './signatureProvider';

export function activate(context: vscode.ExtensionContext) {
    console.log('DBCube Query Builder Snippets extension is now active');

    // Register completion provider for TypeScript and JavaScript
    const completionProvider = new DbcubeCompletionProvider();
    const completionDisposable = vscode.languages.registerCompletionItemProvider(
        ['typescript', 'javascript'],
        completionProvider,
        '.', '(', '"', "'"
    );

    // Register hover provider for documentation
    const hoverProvider = new DbcubeHoverProvider();
    const hoverDisposable = vscode.languages.registerHoverProvider(
        ['typescript', 'javascript'],
        hoverProvider
    );

    // Register signature help provider for method parameters
    const signatureProvider = new DbcubeSignatureProvider();
    const signatureDisposable = vscode.languages.registerSignatureHelpProvider(
        ['typescript', 'javascript'],
        signatureProvider,
        '(', ','
    );

    // Register command to insert query template
    const insertTemplateCommand = vscode.commands.registerCommand(
        'dbcubeSnippets.insertQueryTemplate',
        () => {
            const editor = vscode.window.activeTextEditor;
            if (editor) {
                const template = `
// DBCube Query Template
const db = dbcube.database('your_database');
const result = await db.table('your_table')
    .select(['column1', 'column2'])
    .where('column', '=', 'value')
    .orderBy('created_at', 'DESC')
    .limit(10)
    .get();
                `.trim();

                editor.insertSnippet(new vscode.SnippetString(template));
            }
        }
    );

    // Register command to show documentation
    const showDocsCommand = vscode.commands.registerCommand(
        'dbcubeSnippets.showDocumentation',
        () => {
            vscode.env.openExternal(vscode.Uri.parse('https://dbcube.com/docs'));
        }
    );

    // Add all disposables to context
    context.subscriptions.push(
        completionDisposable,
        hoverDisposable,
        signatureDisposable,
        insertTemplateCommand,
        showDocsCommand
    );

    // Show welcome message on first activation
    const config = vscode.workspace.getConfiguration('dbcubeSnippets');
    if (config.get('showWelcomeMessage', true)) {
        vscode.window.showInformationMessage(
            'DBCube Query Builder Snippets is ready! Start typing db.table() to see intelligent suggestions.',
            'Got it!',
            'Show Documentation'
        ).then(selection => {
            if (selection === 'Show Documentation') {
                vscode.commands.executeCommand('dbcubeSnippets.showDocumentation');
            }
        });
    }
}

export function deactivate() {
    console.log('DBCube Query Builder Snippets extension has been deactivated');
}