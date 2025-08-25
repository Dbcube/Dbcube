import * as vscode from 'vscode';

export class CubeFormattingProvider implements vscode.DocumentFormattingEditProvider {
    
    provideDocumentFormattingEdits(
        document: vscode.TextDocument,
        options: vscode.FormattingOptions,
        token: vscode.CancellationToken
    ): vscode.ProviderResult<vscode.TextEdit[]> {
        
        const edits: vscode.TextEdit[] = [];
        const text = document.getText();
        const lines = text.split('\n');
        
        let indentLevel = 0;
        const indentString = options.insertSpaces ? ' '.repeat(options.tabSize) : '\t';
        
        for (let i = 0; i < lines.length; i++) {
            const line = lines[i];
            const trimmedLine = line.trim();
            
            // Skip empty lines
            if (trimmedLine === '') {
                continue;
            }
            
            // Calculate indent level
            const newIndentLevel = this.calculateIndentLevel(trimmedLine, indentLevel);
            const expectedIndent = indentString.repeat(newIndentLevel);
            
            // Check if line needs reformatting
            if (line !== expectedIndent + trimmedLine) {
                const range = new vscode.Range(i, 0, i, line.length);
                const newText = expectedIndent + trimmedLine;
                edits.push(vscode.TextEdit.replace(range, newText));
            }
            
            // Update indent level for next line
            indentLevel = this.getNextIndentLevel(trimmedLine, newIndentLevel);
        }
        
        return edits;
    }
    
    private calculateIndentLevel(line: string, currentLevel: number): number {
        // Decrease indent for closing brackets at start of line
        if (line.trim().startsWith('}') || line.trim().startsWith(')') || line.trim().startsWith(']);')) {
            return Math.max(0, currentLevel - 1);
        }
        
        return currentLevel;
    }
    
    private getNextIndentLevel(line: string, currentLevel: number): number {
        const trimmed = line.trim();
        
        // Increase indent after opening brackets
        if (trimmed.endsWith('{') && !trimmed.endsWith('});')) {
            return currentLevel + 1;
        }
        
        // Special case for @compute(() => { - needs extra indent
        if (trimmed.includes('@compute(()=>{') || trimmed.includes('@compute(() => {')) {
            return currentLevel + 1;
        }
        
        // Decrease indent after closing brackets
        if (trimmed.endsWith('});') || (trimmed.endsWith('}') && !trimmed.includes('{'))) {
            return Math.max(0, currentLevel - 1);
        }
        
        return currentLevel;
    }
}