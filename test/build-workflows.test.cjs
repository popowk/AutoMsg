'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const read=file=>fs.readFileSync(path.join(__dirname,'../.github/workflows',file),'utf8').replace(/\r\n/g,'\n');
test('Linux builds from the committed lock and only publishes tested main artifacts',()=>{
 const y=read('build.yml'),publish=y.slice(y.indexOf('  publish:'));
 assert.match(y,/linux:\n    needs: dependencies/);
 assert.match(y,/liteManifest\(p,l\)/);
 assert.equal((y.match(/npm ci --no-audit --no-fund --prefer-offline/g)||[]).length,1);
 assert.match(publish,/needs: linux/);
 assert.match(publish,/github\.ref == 'refs\/heads\/main' && github\.event_name != 'pull_request'/);
 assert.doesNotMatch(y,/git push|npm install --package-lock-only/);
 assert.match(publish,/name: linux-lite-build/);
 assert.match(publish,/AutoMsg-Lite-\$version-linux-arm64\.tar\.gz/);
 assert.match(y,/runs-on: ubuntu-24\.04-arm/);
});
test('trusted merge workflow cannot execute PR content and requires the exact owner head and tested base',()=>{
 const y=read('merge-verified.yml');
 for(const s of ['.actor.login == $owner','.user.login == $owner','.head.repo.full_name == $repo','.head.sha == $head','.base.ref == "main"','--match-head-commit "$head"','Linux ARM64 build must succeed','Main advanced since the tested merge base'])assert.ok(y.includes(s),s);
 assert.doesNotMatch(y,/actions\/checkout|actions\/download-artifact|--admin/);
});
test('release reconciliation dispatches missing main builds or retries current terminal builds once',()=>{
 const y=read('reconcile-release.yml');
 assert.match(y,/head_sha=\$head/);assert.match(y,/\.head_branch == "main"/);assert.match(y,/\.event == "push" or \.event == "workflow_dispatch"/);
 assert.ok(y.includes('.status != "completed" or .conclusion == "success"'));assert.ok(y.includes('"$attempt" == 1'));assert.ok(y.includes('"$conclusion" == failure || "$conclusion" == cancelled'));assert.ok(y.includes('gh run rerun "$id" --repo "$REPO"'));assert.ok(y.includes('bounded retry exhausted'));assert.match(y,/gh workflow run build\.yml --repo "\$REPO" --ref main/);
 assert.doesNotMatch(y,/contents: write|git push|gh pr merge/);
});

test('only the strict verified merge workflow handles successful PR builds',()=>{
 assert.equal(fs.existsSync(path.join(__dirname,'../.github/workflows/merge.yml')),false);
 const y=read('merge-verified.yml');
 assert.equal(fs.existsSync(path.join(__dirname,'../.github/workflows/verified-merge.yml')),false);
 assert.match(y,/workflow_dispatch:/);assert.ok(y.includes('inputs.run_id'));assert.ok(y.includes('.run_attempt == $attempt'));assert.ok(y.includes('.name == "dependencies" and .conclusion == "success"'));
 assert.match(y,/secrets\.AUTOMSG_RELEASE_TOKEN \|\| github\.token/);
 assert.match(y,/if \[\[ "\$USE_PAT" != true \]\]; then/);
 assert.match(y,/gh workflow run build\.yml --repo "\$REPO" --ref main/);
});


test('publication permits verified ancestors but rejects rewritten history and older channel releases',()=>{
 const y=read('build.yml'),publish=y.slice(y.indexOf('  publish:'));
 assert.ok(publish.includes('compare/$GITHUB_SHA...$main'));
 assert.ok(publish.includes('"$relation" != ahead && "$relation" != identical'));
 assert.ok(publish.includes('node scripts/release-guard.cjs "$tag"'));
 assert.ok(publish.includes('A newer release already exists in this channel'));
 assert.ok(publish.includes('verify_main_ancestry\n          gh release edit "$tag" --draft=false'));
 assert.doesNotMatch(publish,/Superseded main commit; skip publication/);
});


test('CI builds and tests exactly once per native platform on Node.js 26',()=>{
 const y=read('build.yml');assert.equal((y.match(/node-version: 26/g)||[]).length,3);
 assert.equal((y.match(/- run: npm test/g)||[]).length,1);
 const file=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
 assert.ok(file('scripts/build-lite-linux.sh').includes('requireNode26()'));
 assert.ok(file('scripts/hot-package.cjs').includes("compatibility=['lite',26,"));
});

test('release numbering advances from the package version independent of CI run numbers',()=>{
 const {buildVersion}=require('../scripts/build-version.cjs');
 assert.equal(buildVersion('0.2.1',0),'0.2.1');
 assert.equal(buildVersion('0.2.1',1),'0.2.2');
 assert.throws(()=>buildVersion('0.2.1',-1));
 const y=read('build.yml');
 assert.ok(y.includes('tag="v$version"'));assert.ok(y.includes('channel=stable'));
 for(const job of ['linux','publish'])assert.ok(y.split('  '+job+':')[1].split('node scripts/build-version.cjs')[0].includes('fetch-depth: 0'));
});

const {decision}=require('../scripts/release-guard.cjs');
const r=(tag_name,draft=false)=>({tag_name,draft});
test('verified publication refuses a newer already-published version in the same channel',()=>{
 assert.equal(decision('v0.2.5-preview',[[r('v0.2.1-preview')],[r('v0.2.6-preview')]]),'skip');
 assert.equal(decision('v0.2.5-preview',[[r('v0.2.5-preview')]]),'publish');
 assert.equal(decision('v0.2.5-preview',[[r('v0.2.6-preview',true),r('v0.2.4-preview'),r('custom')]]),'publish');
 assert.equal(decision('v0.2.5-preview',[[r('v0.2.0')]]),'publish');
 assert.equal(decision('v1.9.99',[[r('v1.10.0')]]),'skip');
 assert.equal(decision('v1.10.0',[[r('v1.9.99'),r('v2.0.0-preview')]]),'publish');
 assert.throws(()=>decision('bad',[]),/Invalid/);
 assert.throws(()=>decision('v0.2.5-preview',{}),/Invalid/);
 assert.throws(()=>decision('v0.2.5-preview',[[{}]]),/Invalid/);
});
