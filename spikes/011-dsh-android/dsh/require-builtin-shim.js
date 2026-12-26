'use strict'
const r = id => require(id)
exports.requireBuiltin = r; exports.isAllowedInternalId = () => true; exports.getBindingInfo = () => ({ source: 'expose-internals' })
exports.default = { ...exports }
