// Config minima para los tests de core: nunca se conecta a nada, pero el
// constructor de Engine necesita un dbcube.config.js valido en el cwd.
module.exports = function (config) {
    config.set({
        databases: {
            'test-verdict': { type: 'sqlite', config: { DATABASE: '.dbcube/test-verdict' } },
        },
    });
};
