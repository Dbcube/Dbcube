# Change Log

All notable changes to the "cube-lang" extension will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.1.0]

### Added
- **Vector & AI support for `.cube`** (Dbcube Data + AI ORM):
  - New column types `vector` and `blob` (completion, validation, hover).
  - New vector-column properties: `dimension`, `metric`, `index`, `from`, `model`,
    `sync` — with value completion (`cosine`/`euclidean`/`dotProduct`,
    `hnsw`/`ivfflat`/`none`, `auto`/`manual`, common dimensions 1536/3072/768).
  - New snippets: `vector-column`, `table-vector`, `blob-column`.

## [0.0.1] - 2024-01-XX

### Added

#### 🎨 Syntax Highlighting
- Complete syntax highlighting for `.cube` files
- Context-aware highlighting for keys (`name`, `description`, `function`)
- Property highlighting for (`type`, `length`, `options`, `value`)
- Decorator highlighting for all cube decorators
- Support for comments, strings, numbers, arrays, and objects

#### 🎯 Intelligent Auto-completion
- **File-type specific suggestions**: Only relevant decorators per file type
  - Table files: `@database`, `@meta`, `@columns`, `@compute`, `@column`
  - Seeder files: `@database`, `@table`, `@fields`, `@dataset`
  - Trigger files: `@database`, `@table`, `@beforeAdd`, `@afterAdd`, etc.
- **Smart snippets**: Complete code structures auto-generated
- **Cross-reference completion**: Existing databases, tables, and columns
- **Contextual property completion**: Column types, options, and more

#### 🔍 Real-time Validation
- **Schema validation**: Cross-file reference validation
- **Duplicate detection**: Warns about duplicate table definitions
- **Required field validation**: Mandatory decorators and keys
- **Type checking**: Data types in seeder datasets
- **Constraint validation**: Proper decorator usage per file type

#### 📁 File Type Support
- **Table Definition Files** (`*.table.cube`): Schema definitions
- **Seeder Files** (`*.seeder.cube`): Test data definitions  
- **Trigger Files** (`*.trigger.cube`): Database trigger logic

#### 🚀 Performance Optimizations
- Debounced validation to prevent VS Code freezing
- Asynchronous file processing with yield control
- Concurrent validation prevention
- Error resilience and recovery
- Limited batch processing (max 50 files)

#### 💡 Developer Experience
- **Hover documentation** for all decorators
- **Rich code snippets** for common patterns
- **IntelliSense support** with contextual suggestions
- **Error diagnostics** with helpful messages
- **Cross-file validation** for consistency

### Fixed
- Performance issues that could cause VS Code to hang
- Auto-completion showing irrelevant suggestions
- Validation errors in large workspaces
- Memory leaks during file processing

### Technical Details
- Built with VS Code Extension API 1.74.0+
- TypeScript implementation for type safety
- TextMate grammar for syntax highlighting
- Comprehensive error handling and logging