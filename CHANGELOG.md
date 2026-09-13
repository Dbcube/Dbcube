# Change Log

All notable changes to the Dbcube Query Builder Snippets extension will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.2.0] - 2026-07-26

### Added
- **Data + AI methods** (vector search & RAG): completion, hover and snippets for
  `search`, `vector`, `similarTo`, `topK`, `minScore`, `metric`, `withScore`,
  `reEmbed`, `add`, `import`, `importDirectory`, `answer`, `chat`,
  `clearEmbeddings`.
- New snippets: `dbcube-ai-configure`, `dbcube-search`, `dbcube-search-hybrid`,
  `dbcube-similar`, `dbcube-add`, `dbcube-import`, `dbcube-import-dir`,
  `dbcube-answer`, `dbcube-chat` (JavaScript + TypeScript).

## [1.1.2] - 2026-07-03

### Changed
- 🏷️ Renamed the extension to **Dbcube Snippets** (was "Dbcube Query Builder Snippets"). Extension ID is unchanged (`Dbcube.dbcube-snippets`).

## [1.1.1] - 2026-07-03

### Added
- ✨ Full query-builder coverage — completions, hover docs and signature help for the last missing methods: `whereGroup()` (parenthesized OR groups), `batch()` (atomic writes in one round-trip), `useComputes()` and `useTriggers()`
- 📝 New snippets: `dbcube-where-group`, `dbcube-batch`, `dbcube-use-computes`, `dbcube-use-triggers`

## [1.1.0] - 2026-06-11

### Added
- ✨ Completions + hover docs for the v2 Query Builder API: `transaction()`, `raw()`, `upsert()`, `increment()`, `decrement()`, `truncate()`, `exists()`, `paginate()`, `chunk()`, `offset()`, `whereNotIn()`, `having()`, `selectRaw()`, `with()` (eager loading)
- 📝 New snippets: `dbcube-transaction`, `dbcube-raw`, `dbcube-upsert`, `dbcube-increment`, `dbcube-decrement`, `dbcube-truncate`, `dbcube-exists`, `dbcube-chunk`, `dbcube-with`, `dbcube-with-one`, `dbcube-where-not-in`, `dbcube-having`, `dbcube-group-agg`, `dbcube-offset`

### Changed
- 🛠 `dbcube-paginate` now uses the native `paginate(page, perPage)` method (items + total + totalPages + hasNext/hasPrev in one call)
- 🛠 `dbcube-transaction` now generates the real `db.transaction(async (trx) => { ... })` API with automatic rollback

### Fixed
- 🐛 Aggregation snippets (`dbcube-count`, `dbcube-sum`, `dbcube-avg`, `dbcube-max`, `dbcube-min`) no longer chain `.first()` — aggregations execute immediately and return a number

## [1.0.0] - 2024-XX-XX

### Added
- 🎉 Initial release of Dbcube Query Builder Snippets extension
- ✨ Intelligent autocompletion for all Dbcube Query Builder methods
- 📖 Rich documentation on hover with examples and parameter information
- 🔧 Parameter hints and signature help for method calls
- 📝 25+ comprehensive snippets for common query patterns
- 🎯 Context-aware suggestions that only appear in Dbcube contexts
- 🔍 Support for TypeScript and JavaScript files
- ⚡ Special handling for `IS NULL` and `IS NOT NULL` operators
- 🚀 Smart method chaining suggestions
- 📚 Complete CRUD operation templates
- 🔐 Authentication query patterns
- 📄 Pagination helpers
- 🔎 Search query templates with LIKE operations
- 🔗 JOIN operation snippets (INNER, LEFT, RIGHT)
- 📊 Aggregation method support (COUNT, SUM, AVG, MAX, MIN)
- ⚙️ Configurable settings for customizing extension behavior
- 🎨 Categorized suggestions with priority sorting
- 💡 Command palette integration
- 🛠️ Extension commands for quick template insertion
- 📋 Copy existing icons and branding from Dbcube ecosystem

### Features
- **Intelligent Autocompletion**: Context-aware method suggestions
- **Rich Documentation**: Hover documentation with examples
- **Parameter Hints**: Live parameter suggestions during typing
- **Comprehensive Snippets**: 25+ query patterns and templates
- **TypeScript Support**: Full TypeScript integration with proper type hints
- **JavaScript Support**: Works seamlessly with JavaScript files
- **Configurable**: Customizable through VS Code settings
- **Performance Optimized**: Only activates in relevant contexts

### Supported Methods
- Query building: `select`, `where`, `orWhere`, `whereNull`, `whereNotNull`
- Conditions: `whereBetween`, `whereIn`, `whereGroup`
- Joins: `join`, `leftJoin`, `rightJoin`
- Sorting & Grouping: `orderBy`, `groupBy`, `distinct`
- Pagination: `limit`, `page`
- Aggregations: `count`, `sum`, `avg`, `max`, `min`
- Execution: `get`, `first`, `find`
- Modifications: `insert`, `update`, `delete`

### Snippet Categories
- Database connection and initialization
- Basic CRUD operations
- Complex query patterns
- Authentication workflows
- Pagination implementations
- Search functionality
- Aggregation queries
- Transaction patterns

## [Unreleased]

### Planned Features
- 🌐 Multi-language support (Spanish, French, etc.)
- 🎨 Custom themes and styling options
- 📊 Query performance hints and optimization suggestions
- 🔄 Real-time query validation
- 📁 Project-specific snippet customization
- 🏷️ Database schema integration for column suggestions
- 🔍 Advanced search and filtering within snippets
- 📈 Usage analytics and popular pattern insights