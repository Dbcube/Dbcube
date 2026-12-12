import * as vscode from 'vscode';

export class CubeDocumentSemanticTokensProvider implements vscode.DocumentSemanticTokensProvider {
    
    static readonly legend = new vscode.SemanticTokensLegend([
        'annotation', 'property', 'string', 'number', 'keyword', 'type', 'function', 'variable', 'comment'
    ]);

    provideDocumentSemanticTokens(
        document: vscode.TextDocument,
        token: vscode.CancellationToken
    ): vscode.ProviderResult<vscode.SemanticTokens> {
        
        const builder = new vscode.SemanticTokensBuilder(CubeDocumentSemanticTokensProvider.legend);
        const text = document.getText();
        const lines = text.split('\n');

        for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
            const line = lines[lineIndex];
            this.processLine(builder, line, lineIndex);
        }

        return builder.build();
    }

    private processLine(builder: vscode.SemanticTokensBuilder, line: string, lineIndex: number): void {
        // Process annotations
        const annotationRegex = /@(\w+)/g;
        let match;
        while ((match = annotationRegex.exec(line)) !== null) {
            builder.push(
                lineIndex,
                match.index,
                match[0].length,
                this.getTokenType('annotation'),
                0
            );
        }

        // Process strings
        const stringRegex = /(["'])((?:(?!\1)[^\\]|\\.)*)(\1)/g;
        while ((match = stringRegex.exec(line)) !== null) {
            builder.push(
                lineIndex,
                match.index,
                match[0].length,
                this.getTokenType('string'),
                0
            );
        }

        // Process numbers
        const numberRegex = /\b\d+(\.\d+)?\b/g;
        while ((match = numberRegex.exec(line)) !== null) {
            builder.push(
                lineIndex,
                match.index,
                match[0].length,
                this.getTokenType('number'),
                0
            );
        }

        // Process keywords
        const keywordRegex = /\\b(primary|autoincrement|not null|null|unique|index|function|return|const|let|var)\\b/g;
        while ((match = keywordRegex.exec(line)) !== null) {
            builder.push(
                lineIndex,
                match.index,
                match[0].length,
                this.getTokenType('keyword'),
                0
            );
        }

        // Process data types
        const typeRegex = /\\b(varchar|int|string|text|boolean|date|datetime|timestamp|decimal|float|double)\\b/g;
        while ((match = typeRegex.exec(line)) !== null) {
            builder.push(
                lineIndex,
                match.index,
                match[0].length,
                this.getTokenType('type'),
                0
            );
        }

        // Process properties
        const propertyRegex = /\\b(type|length|options|defaultValue|value|name|description)(?=\\s*:)/g;
        while ((match = propertyRegex.exec(line)) !== null) {
            builder.push(
                lineIndex,
                match.index,
                match[0].length,
                this.getTokenType('property'),
                0
            );
        }

        // Process functions
        const functionRegex = /\\b(console|log|error|warn|info)\\b/g;
        while ((match = functionRegex.exec(line)) !== null) {
            builder.push(
                lineIndex,
                match.index,
                match[0].length,
                this.getTokenType('function'),
                0
            );
        }

        // Process comments
        const commentRegex = /(\/\/.*$|\/\*[\s\S]*?\*\/)/g;
        while ((match = commentRegex.exec(line)) !== null) {
            builder.push(
                lineIndex,
                match.index,
                match[0].length,
                this.getTokenType('comment'),
                0
            );
        }
    }

    private getTokenType(tokenType: string): number {
        return CubeDocumentSemanticTokensProvider.legend.tokenTypes.indexOf(tokenType);
    }
}