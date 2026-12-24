def get_message(name):
    if not name.startswith("aimdk_msgs/"):
        raise ModuleNotFoundError(name)
    return name
