import importlib.util
s=importlib.util.spec_from_file_location('upload','scripts/manager-refreshed-version-upload.py')
m=importlib.util.module_from_spec(s);s.loader.exec_module(m)
assert m.p.ARTIFACT == 16210034399
assert m.p.SOURCE == "e20f676cf3d62991618072e44eb67bf712031535"
assert m.p.ARCHIVE == "fca2ea7f0881f0d58c6fe943f27dda37a677c80a5ee3dcd628f901bb87f59685"
assert m.p.WORKER == "bb64693ff1ebbdb4bd88ee860ffb6916118ed03bd6113768153f33464e54ee5e"
assert m.p.MANIFEST == "61821a9cacb68c12a60793b86a2e3960d74ca1161d3442daf9caa7e45517a374"
assert m.p.ASSET_COUNT == 296
assert m.p.ROLLBACK_DEPLOYMENT == "8c7e7ee0-6727-4f7b-a1b9-1b1c34f5d501"
c=m.Client('synthetic-test-value-not-a-real-token')
for method,path in [('POST',m.SCRIPT+'/deployments'),('POST',m.ROOT+'/d1/database/'+m.p.DB+'/query'),('POST',m.ROOT+'/workers/workers'),('DELETE',m.VERSIONS),('GET','/accounts/production'),('PUT',m.VERSIONS),('POST',m.VERSIONS)]:
    try:c.request(method,path,body={} if method=='POST' else None)
    except ValueError:continue
    raise AssertionError('Forbidden path accepted')
assert len(m.WRITES)==3 and m.VERSIONS+'?deploy=false' in m.WRITES
class Inventory:
    active_version = m.p.ROLLBACK_VERSION
    def request(self, method, path):
        assert method == 'GET'
        return {
            m.ROOT+'/d1/database/'+m.p.DB: {
                'uuid': m.p.DB, 'name': 'bw-manager-invitations-synthetic-staging',
                'num_tables': 14, 'read_replication': {'mode': 'disabled'},
            },
            m.ZONE_ROOT: {
                'id': m.ZONE, 'account': {'id': m.p.ACCOUNT}, 'name': 'thebedesk-test.win',
            },
            m.SCRIPT+'/deployments': [{
                'id': m.p.ROLLBACK_DEPLOYMENT,
                'versions': [{'version_id': self.active_version, 'percentage': 100}],
            }],
            m.SCRIPT+'/subdomain': {'enabled': False, 'previews_enabled': False},
            m.ROOT+'/workers/domains': [],
            m.ZONE_ROOT+'/workers/routes': [],
            m.ZONE_ROOT+'/dns_records': [],
            m.ROOT+'/access/apps': [{}],
            m.ROOT+'/access/policies': [{}],
            m.ROOT+'/access/identity_providers': [{}],
            m.ROOT+'/access/organizations': {},
            m.VERSIONS: [{'id': m.p.ROLLBACK_VERSION}],
        }[path]
from unittest.mock import patch
inventory = Inventory()
with patch.object(m.access_checks, 'verify_access') as verify_access:
    assert m.inventory(inventory) == {m.p.ROLLBACK_VERSION}
    verify_access.assert_called_once()
    inventory.active_version = 'unexpected-version'
    try:
        m.inventory(inventory)
    except ValueError as exc:
        assert 'rollback deployment differs' in str(exc)
    else:
        raise AssertionError('Unexpected active Worker accepted')
print('Offline write boundary and live rollback baseline checks passed')
