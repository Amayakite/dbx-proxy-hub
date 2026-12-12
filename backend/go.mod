module github.com/Amayakite/dbx-proxy-hub

go 1.23.0

require (
	github.com/t8y2/dbx/plugins/sdk/go/dbx-plugin-sdk v0.1.0
	go.yaml.in/yaml/v3 v3.0.4
)

replace github.com/t8y2/dbx/plugins/sdk/go/dbx-plugin-sdk => ../node_modules/@dbx-app/plugin-cli/sdk-root/plugins/sdk/go/dbx-plugin-sdk
