import assert from 'node:assert/strict';
import test from 'node:test';
import { firstNavigationLeaf, navigationTarget, resolveHybridNavigation, visibleNavigationRoutes } from '../src/utils/hybrid-navigation.js';
const node = (path, children, extra = {}) => ({ path, meta: { title: path }, ...(children ? { children } : {}), ...extra });

test('current deep link selects the authorized root and projects only its visible secondary menus', () => {
    const routes = [node('/home'), node('/engine', [node('forms', [node('design')]), node('private', undefined, { Display:'0' })]), node('/admin', [node('users')])];
    const snapshot = JSON.stringify(routes);
    const state = resolveHybridNavigation(routes, '/engine/forms/design');
    assert.equal(state.activeRoot, '/engine');
    assert.deepEqual(state.sidebarRoutes.map(route => route.path), ['/engine/forms']);
    assert.equal(JSON.stringify(routes), snapshot, 'route projection must not rewrite the shared permission tree');
    assert.equal(firstNavigationLeaf(state.root), '/engine/forms/design');
});

test('one child stays secondary, leaf roots remove the sidebar, and an explicit selection wins', () => {
    const routes = [node('/leaf'), node('/one', [node('child')])];
    assert.equal(resolveHybridNavigation(routes, '/one/child').sidebarRoutes.length, 1);
    assert.deepEqual(resolveHybridNavigation(routes, '/one/child', '/leaf').sidebarRoutes, []);
    assert.equal(resolveHybridNavigation(routes, '/leaf').activeRoot, '/leaf');
    assert.deepEqual(resolveHybridNavigation([], '/missing').sidebarRoutes, []);
});

test('hybrid sidebar counts only authorized visible leaves and caps at two without rewriting the tree',()=>{
    for(const [children,count]of [[[],0],[[node('only')],1],[[node('a'),node('b')],2],[[node('folder',[node('a'),node('b')])],2],[[node('folder',[node('one')])],1],[[node('folder',[node('hidden',undefined,{hidden:true})])],0]]){
        const routes=[node('/root',children)],before=JSON.stringify(routes),state=resolveHybridNavigation(routes,'/root');assert.equal(state.sidebarChoiceCount,count);assert.equal(JSON.stringify(routes),before);
    }
    const routes=[node('/root',[node('one'),node('numeric',undefined,{Display:0}),node('text',undefined,{Display:'0'}),node('hidden',undefined,{hidden:true}),{path:'no-meta'}])];
    assert.equal(resolveHybridNavigation(routes,'/root').sidebarChoiceCount,1);routes[0].children.push(node('authorized-second'));assert.equal(resolveHybridNavigation(routes,'/root').sidebarChoiceCount,2);
});

test('hidden routes and raw invalid inputs cannot populate navigation, query and external destinations stay intact', () => {
    assert.deepEqual(visibleNavigationRoutes(null), []);
    assert.deepEqual(visibleNavigationRoutes([node('/no', undefined, { hidden:true }), node('/zero', undefined, { Display:0 }), { path:'/no-meta' }]), []);
    assert.equal(navigationTarget(node('/orders', undefined, { UrlParam:'kind=a' })), '/orders?kind=a');
    assert.equal(firstNavigationLeaf(node('/group', [node('https://example.com/item', undefined, { UrlParam:'kind=a' })])), 'https://example.com/item?kind=a');
    const state = resolveHybridNavigation([node('/group', [node('orders', undefined, { UrlParam:'kind=a' })])], '/group/orders');
    assert.equal(navigationTarget(state.sidebarRoutes[0]), '/group/orders?kind=a');
});
