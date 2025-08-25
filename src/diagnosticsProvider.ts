import * as vscode from 'vscode';

export class CubeDiagnosticsProvider {
    private diagnosticCollection: vscode.DiagnosticCollection;

    constructor() {
        this.diagnosticCollection = vscode.languages.createDiagnosticCollection('cube');
    }

    activate(context: vscode.ExtensionContext): vscode.Disposable {
        // Listen for document changes
        const documentChangeDisposable = vscode.workspace.onDidChangeTextDocument(event => {
            if (event.document.languageId === 'cube') {
                this.validateDocument(event.document);
            }
        });

        // Listen for document open
        const documentOpenDisposable = vscode.workspace.onDidOpenTextDocument(document => {
            if (document.languageId === 'cube') {
                this.validateDocument(document);
            }
        });

        // Listen for document close
        const documentCloseDisposable = vscode.workspace.onDidCloseTextDocument(document => {
            this.diagnosticCollection.delete(document.uri);
        });

        context.subscriptions.push(
            this.diagnosticCollection,
            documentChangeDisposable,
            documentOpenDisposable,
            documentCloseDisposable
        );

        return this.diagnosticCollection;
    }

    validateDocument(document: vscode.TextDocument): void {
        const diagnostics: vscode.Diagnostic[] = [];
        const text = document.getText();
        const lines = text.split('\n');

        for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
            const line = lines[lineIndex];
            
            // Only validate annotations for unknown ones
            this.validateUnknownAnnotations(line, lineIndex, diagnostics);
            
            // Validate data types
            this.validateDataTypes(line, lineIndex, diagnostics, document);
        }

        this.diagnosticCollection.set(document.uri, diagnostics);
    }

    private validateAnnotations(line: string, lineIndex: number, diagnostics: vscode.Diagnostic[]): void {
        // Check for malformed annotations - but only if they appear to need parameters
        // Skip simple annotations like @database("name") and @table("name")
        const malformedAnnotations = /@(meta|columns|fields|dataset|beforeAdd|afterAdd|beforeUpdate|afterUpdate|beforeDelete|afterDelete|compute)\s*(?![({])/g;
        let match;
        while ((match = malformedAnnotations.exec(line)) !== null) {
            const diagnostic = new vscode.Diagnostic(
                new vscode.Range(lineIndex, match.index, lineIndex, match.index + match[0].length),
                `Annotation '${match[0]}' is missing opening parenthesis`,
                vscode.DiagnosticSeverity.Error
            );
            diagnostic.source = 'cube';
            diagnostics.push(diagnostic);
        }

    }

    private validateUnknownAnnotations(line: string, lineIndex: number, diagnostics: vscode.Diagnostic[]): void {
        // Check for unknown annotations
        const knownAnnotations = [
            'database', 'table', 'meta', 'columns', 'fields', 'dataset',
            'beforeAdd', 'afterAdd', 'beforeUpdate', 'afterUpdate', 'beforeDelete', 'afterDelete',
            'compute', 'column'
        ];

        const annotationRegex = /@(\w+)/g;
        let match;
        while ((match = annotationRegex.exec(line)) !== null) {
            if (!knownAnnotations.includes(match[1])) {
                const diagnostic = new vscode.Diagnostic(
                    new vscode.Range(lineIndex, match.index, lineIndex, match.index + match[0].length),
                    `Unknown annotation '@${match[1]}'. Did you mean one of: ${knownAnnotations.join(', ')}?`,
                    vscode.DiagnosticSeverity.Warning
                );
                diagnostic.source = 'cube';
                diagnostics.push(diagnostic);
            }
        }
    }

    private validateSyntax(line: string, lineIndex: number, diagnostics: vscode.Diagnostic[]): void {
        // Check for unmatched brackets only on lines that should be complete statements
        const openBrackets = (line.match(/[({[]/g) || []).length;
        const closeBrackets = (line.match(/[)\]}]/g) || []).length;
        
        // Only check bracket matching for lines that end with semicolon and appear to be complete statements
        if (line.trim().endsWith(';') && line.trim().includes('}') && openBrackets !== closeBrackets) {
            const diagnostic = new vscode.Diagnostic(
                new vscode.Range(lineIndex, 0, lineIndex, line.length),
                'Unmatched brackets detected',
                vscode.DiagnosticSeverity.Error
            );
            diagnostic.source = 'cube';
            diagnostics.push(diagnostic);
        }

        // Check for missing semicolons at the end of annotation blocks
        if (line.includes('})') && !line.includes('});')) {
            const diagnostic = new vscode.Diagnostic(
                new vscode.Range(lineIndex, line.length - 1, lineIndex, line.length),
                'Missing semicolon after annotation block',
                vscode.DiagnosticSeverity.Error
            );
            diagnostic.source = 'cube';
            diagnostic.code = 'missing-semicolon';
            diagnostics.push(diagnostic);
        }

        // Check for invalid string quotes
        const stringRegex = /(['"])[^'"]*(['"])/g;
        let match;
        while ((match = stringRegex.exec(line)) !== null) {
            if (match[1] !== match[2]) {
                const diagnostic = new vscode.Diagnostic(
                    new vscode.Range(lineIndex, match.index, lineIndex, match.index + match[0].length),
                    'Mismatched string quotes',
                    vscode.DiagnosticSeverity.Error
                );
                diagnostic.source = 'cube';
                diagnostics.push(diagnostic);
            }
        }
    }

    private validateDataTypes(line: string, lineIndex: number, diagnostics: vscode.Diagnostic[], document?: vscode.TextDocument): void {
        // Check for invalid data types
        const validTypes = ['varchar', 'int', 'string', 'text', 'boolean', 'date', 'datetime', 'timestamp', 'decimal', 'float', 'double'];
        const typeRegex = /type:\s*["'](\w+)["']/g;
        
        let match;
        while ((match = typeRegex.exec(line)) !== null) {
            if (!validTypes.includes(match[1])) {
                const diagnostic = new vscode.Diagnostic(
                    new vscode.Range(lineIndex, match.index, lineIndex, match.index + match[0].length),
                    `Invalid data type '${match[1]}'. Valid types are: ${validTypes.join(', ')}`,
                    vscode.DiagnosticSeverity.Error
                );
                diagnostic.source = 'cube';
                diagnostics.push(diagnostic);
            }
        }

        // Check for varchar without length (but check multiline context)
        if (line.includes('type: "varchar"') && document) {
            // Check if length is defined in the next few lines
            const textLines = document.getText().split('\n');
            const hasLengthNearby = textLines.slice(lineIndex, Math.min(lineIndex + 5, textLines.length))
                .some(nextLine => nextLine.includes('length:'));
            
            if (!hasLengthNearby) {
                const diagnostic = new vscode.Diagnostic(
                    new vscode.Range(lineIndex, 0, lineIndex, line.length),
                    'VARCHAR type requires a length specification',
                    vscode.DiagnosticSeverity.Warning
                );
                diagnostic.source = 'cube';
                diagnostics.push(diagnostic);
            }
        }
    }

    private validateRequiredProperties(document: vscode.TextDocument, lineIndex: number, diagnostics: vscode.Diagnostic[]): void {
        const line = document.lineAt(lineIndex).text;
        
        // Check for required database annotation
        if (lineIndex === 0 && !line.includes('@database')) {
            const diagnostic = new vscode.Diagnostic(
                new vscode.Range(0, 0, 0, line.length),
                'Cube files should start with @database annotation',
                vscode.DiagnosticSeverity.Information
            );
            diagnostic.source = 'cube';
            diagnostics.push(diagnostic);
        }

        // Check for empty annotation parameters
        const emptyParamsRegex = /@\w+\(\s*\)/g;
        let match;
        while ((match = emptyParamsRegex.exec(line)) !== null) {
            const diagnostic = new vscode.Diagnostic(
                new vscode.Range(lineIndex, match.index, lineIndex, match.index + match[0].length),
                'Annotation has empty parameters',
                vscode.DiagnosticSeverity.Warning
            );
            diagnostic.source = 'cube';
            diagnostics.push(diagnostic);
        }

        // Validate trigger structure
        const triggerAnnotations = ['beforeAdd', 'afterAdd', 'beforeUpdate', 'afterUpdate', 'beforeDelete', 'afterDelete'];
        for (const trigger of triggerAnnotations) {
            if (line.includes(`@${trigger}`) && line.includes('{')) {
                // This is a simplified check - in a real implementation, you'd parse the entire block
                const requiredProps = ['name', 'function'];
                for (const prop of requiredProps) {
                    if (!document.getText().includes(`${prop}:`)) {
                        const diagnostic = new vscode.Diagnostic(
                            new vscode.Range(lineIndex, 0, lineIndex, line.length),
                            `Trigger annotation requires '${prop}' property`,
                            vscode.DiagnosticSeverity.Error
                        );
                        diagnostic.source = 'cube';
                        diagnostics.push(diagnostic);
                    }
                }
            }
        }
    }
}