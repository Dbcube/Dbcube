# Contributing to Cube Language Support

Thank you for your interest in contributing to the Cube Language Support extension! This document provides guidelines and information for contributors.

## 🚀 Getting Started

### Prerequisites

- **Node.js** 16.x or higher
- **npm** or **yarn**
- **Visual Studio Code** 1.74.0 or higher
- **Git**

### Development Setup

1. **Fork and Clone**
   ```bash
   git clone https://github.com/yourusername/cube-language-support.git
   cd cube-language-support
   ```

2. **Install Dependencies**
   ```bash
   npm install
   ```

3. **Build the Extension**
   ```bash
   npm run compile
   ```

4. **Run in Development Mode**
   - Open the project in VS Code
   - Press `F5` to launch the Extension Development Host
   - Open a `.cube` file to test your changes

## 🛠️ Development Workflow

### Project Structure

```
cube-language-support/
├── src/
│   └── extension.ts          # Main extension logic
├── syntaxes/
│   └── cube.tmLanguage.json  # Syntax highlighting rules
├── snippets/
│   └── cube.json            # Code snippets
├── cubes/                   # Example files for testing
├── language-configuration.json
├── package.json
└── README.md
```

### Key Components

1. **extension.ts**: Main extension logic
   - `CubeValidator`: Handles validation logic
   - Completion provider: Auto-completion and IntelliSense
   - Hover provider: Documentation on hover
   - File watchers: Real-time validation

2. **cube.tmLanguage.json**: TextMate grammar
   - Syntax highlighting rules
   - Token definitions and scopes
   - Pattern matching for different constructs

3. **cube.json**: Code snippets
   - Predefined code templates
   - Contextual snippets for different file types

### Making Changes

#### Adding New Features

1. **Syntax Highlighting**: Edit `syntaxes/cube.tmLanguage.json`
2. **Validation Rules**: Modify the `CubeValidator` class in `src/extension.ts`
3. **Auto-completion**: Update the completion provider
4. **Snippets**: Add to `snippets/cube.json`

#### Testing Changes

1. **Compile**: `npm run compile`
2. **Run**: Press `F5` in VS Code
3. **Test**: Create test `.cube` files to verify functionality
4. **Debug**: Use VS Code debugger with breakpoints

### Building and Packaging

```bash
# Compile TypeScript
npm run compile

# Package extension
npx vsce package

# Install locally for testing
code --install-extension cube-lang-0.0.1.vsix
```

## 🧪 Testing

### Manual Testing

1. Create test files in the `cubes/` directory
2. Test different file types:
   - `test.table.cube`
   - `test.seeder.cube` 
   - `test.trigger.cube`
3. Verify:
   - Syntax highlighting
   - Auto-completion (Ctrl+Space)
   - Validation errors
   - Hover documentation

### Test Scenarios

- **Valid syntax**: Ensure proper highlighting and no errors
- **Invalid syntax**: Check error messages and suggestions
- **Cross-file references**: Verify database/table validation
- **Performance**: Test with multiple files
- **Edge cases**: Empty files, malformed syntax, etc.

## 📝 Code Style

### TypeScript Guidelines

- Use **strict TypeScript** settings
- Add **type annotations** for public methods
- Use **async/await** for asynchronous operations
- Handle **errors gracefully** with try-catch blocks
- Add **JSDoc comments** for complex functions

### Example Code Style

```typescript
/**
 * Validates a cube file and returns diagnostic information
 */
async validateFile(document: vscode.TextDocument): Promise<vscode.Diagnostic[]> {
    try {
        const fileName = path.basename(document.uri.fsPath);
        const diagnostics: vscode.Diagnostic[] = [];
        
        // Validation logic here
        
        return diagnostics;
    } catch (error) {
        console.error(`Error validating file: ${error}`);
        return [];
    }
}
```

### TextMate Grammar Guidelines

- Use **descriptive scope names**
- Follow **VS Code naming conventions**
- Test **regex patterns** thoroughly
- Add **comments** explaining complex patterns

## 📋 Pull Request Process

### Before Submitting

1. **Test thoroughly** with the Extension Development Host
2. **Update documentation** if needed
3. **Add examples** for new features
4. **Check performance** - no VS Code freezing
5. **Verify backwards compatibility**

### PR Guidelines

1. **Clear title** describing the change
2. **Detailed description** with:
   - What changed
   - Why it was needed
   - How to test it
   - Screenshots if applicable
3. **Reference issues** if fixing bugs
4. **Keep changes focused** - one feature per PR

### Review Process

- Code will be reviewed for:
  - **Functionality**: Does it work as expected?
  - **Performance**: No performance regressions?
  - **Code quality**: Readable and maintainable?
  - **Testing**: Adequate test coverage?

## 🐛 Bug Reports

### Before Reporting

1. **Search existing issues** for duplicates
2. **Test with latest version**
3. **Minimal reproduction case**

### Bug Report Template

```markdown
**Describe the bug**
Clear description of what went wrong.

**To Reproduce**
Steps to reproduce:
1. Open file type...
2. Type this code...
3. See error...

**Expected behavior**
What should have happened.

**Screenshots**
If applicable, add screenshots.

**Environment:**
- VS Code version: 
- Extension version:
- OS:

**Sample Code**
Minimal .cube file that reproduces the issue.
```

## 🌟 Feature Requests

### Feature Request Template

```markdown
**Feature Description**
Clear description of the proposed feature.

**Use Case**
Why is this feature needed? What problem does it solve?

**Proposed Solution**
How should this feature work?

**Additional Context**
Any other relevant information.
```

## 📚 Resources

- [VS Code Extension API](https://code.visualstudio.com/api)
- [TextMate Grammar Guide](https://macromates.com/manual/en/language_grammars)
- [Language Server Protocol](https://microsoft.github.io/language-server-protocol/)
- [VS Code Extension Guidelines](https://code.visualstudio.com/api/references/extension-guidelines)

## 📞 Questions?

- **GitHub Issues**: For bugs and feature requests
- **GitHub Discussions**: For general questions and ideas
- **Email**: [your.email@example.com] for private matters

---

Thank you for contributing to Cube Language Support! 🎉